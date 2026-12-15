import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { otherWorkLinks } from "@/db/record-identity";
import { item } from "@/db/schema/tables/item";
import { sourceConnection, sourceSnapshot } from "@/db/schema/source";
import type { AdminCreator } from "@/lib/admin/types";
import { mapWithConcurrency } from "@/lib/map-with-concurrency";
import type { LiveOpenscholarReport } from "@/lib/openscholar-service";
import type { SourceAdapterContext } from "../adapter";
import { openAlexGet, OpenAlexClient } from "../openalex/client";
import type { OpenAlexSourceOptions } from "../openalex/sync";
import { readBoundedResponse } from "../read-bounded-response";
import type { HeldReport } from "./report-records";

type Author = LiveOpenscholarReport["authors"][number];
const institution = z.object({ id: z.string().nullish() });
const candidate = z.object({
	id: z.string(), display_name: z.string(), orcid: z.string().nullish(), ror: z.string().nullish(),
	last_known_institutions: z.array(institution).nullish(),
	affiliations: z.array(z.object({ institution })).nullish(),
});
const page = z.object({ meta: z.object({ count: z.number() }), results: z.array(candidate) });
const authorships = z.object({ authorships: z.array(z.object({ author: institution.nullish() })) });
const nameOf = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const idOf = (value?: string | null) => value?.replace(/^https?:\/\/(?:openalex\.org|orcid\.org)\//iu, "") ?? "";

function supportedBy(author: Author, row: z.infer<typeof candidate>, published: Set<string>) {
	const id = idOf(row.id);
	if (author.organisation) return /^I\d{1,20}$/u.test(id) && /^https:\/\/ror\.org\/[a-z0-9]+$/iu.test(row.ror ?? "");
	if (!/^(?:OSA|A)\d{1,20}$/u.test(id)) return false;
	if (author.orcid) return idOf(row.orcid) === idOf(author.orcid);
	const affiliations = new Set(author.affiliations.map(({ id }) => idOf(id)).filter(Boolean));
	const places = [...(row.last_known_institutions ?? []), ...(row.affiliations ?? []).map((entry) => entry.institution)];
	return published.has(id) || places.some((place) => affiliations.has(idOf(place.id)));
}

/** No name alone, no conflicting ORCID, and never use a person's employer as their own profile. */
export function confirmedAuthor(author: Author, candidates: z.infer<typeof candidate>[], published = new Set<string>()) {
	const name = nameOf(author.name);
	if (!name) return null;
	const matching = new Set(candidates.filter((row) => nameOf(row.display_name) === name && supportedBy(author, row, published)).map((row) => idOf(row.id)));
	const [id] = matching;
	if (matching.size !== 1 || !id) return null;
	// An Openscholar author ID and an OpenAlex ID are independent. For an OSA profile the
	// exact name and ORCID above must stand on their own. Conflicting OpenAlex IDs still veto it.
	if (author.orcid && id.startsWith("OSA")) return id;
	return !author.openalexId || idOf(author.openalexId) === id ? id : null;
}

async function candidatesFor(author: Author, key: string, request?: typeof fetch) {
	const query: Record<string, string> = author.orcid && !author.organisation ? { filter: `orcid:${idOf(author.orcid)}` } : { search: author.name };
	const response = await openAlexGet(key, author.organisation ? "/institutions" : "/authors", { ...query, per_page: "50" }, { signal: AbortSignal.timeout(8000) }, request);
	if (!response.ok) throw new Error(`Profile lookup returned ${response.status}`);
	const body = await readBoundedResponse(response, 2_000_000, 5000, 8000);
	const { meta, results } = page.parse(JSON.parse(new TextDecoder().decode(body)));
	return meta.count > results.length ? [] : results;
}

const verified = z.array(z.object({ name: z.string(), id: z.string().regex(/^(?:OSA|A|I)\d{1,20}$/u).nullable(), organisation: z.boolean(), editorial: z.literal(true).optional() }));
type Byline = z.infer<typeof verified>;
const evidence = z.object({ byline: verified, version: z.string(), retryAt: z.number().nullable() });
type Evidence = z.infer<typeof evidence>;
export type ReportLinks = { previous?: Evidence; current?: Evidence };
type Live = HeldReport & { report: LiveOpenscholarReport };

function automaticLink(creator: AdminCreator, prior?: Byline) {
	return creator.indexId && prior?.some((old) => old.id === creator.indexId && old.name === creator.name);
}

function canLink(creator: AdminCreator, link?: Byline[number]): link is Byline[number] {
	return !!link && !link.editorial && creator.name === link.name && !creator.indexId && !creator.authorProfileId;
}

/** Only the report adapter supplies these matches. Arbitrary source metadata cannot supply a profile link. */
export function linkReportCreators<T extends AdminCreator>(creators: T[] | null | undefined, links?: ReportLinks) {
	const current = links?.current;
	if (!current || !creators) return creators;
	return creators.map((creator, i) => {
		const next = { ...creator };
		// Recheck a previous automatic match even if an ORCID was corrected without changing the name.
		// An editor's different link stays, and explicit creator field overrides still apply after this step.
		if (automaticLink(next, links.previous?.byline)) {
			delete next.indexId;
			delete next.organization;
		}
		const link = current.byline[i];
		if (!canLink(next, link)) return next;
		return { ...next, ...(link.organisation && { organization: true as const }), ...(link.id && { indexId: link.id }) };
	});
}

function authorsOf(record: unknown) {
	const work = authorships.safeParse(record);
	return new Set(work.data?.authorships.map(({ author }) => idOf(author?.id)).filter(Boolean));
}

/** A collection can join a record before it has its own link. Resolve it as the writer does.
 * The last completed check belongs to that shared record, whichever report source ran it. */
async function previousBylines(context: SourceAdapterContext, batch: Live[]) {
	const keys = new Map(batch.flatMap(({ recordKey, itemKey }) => itemKey ? [[recordKey, itemKey] as const] : []));
	const unlinked = batch.filter(({ itemKey }) => !itemKey).map(({ recordKey }) => recordKey);
	if (unlinked.length) {
		const shared = await otherWorkLinks(context.database, context.sourceConnection.key, unlinked);
		for (const { sourceRecordKey, itemKey } of shared) keys.set(sourceRecordKey, itemKey);
	}
	const sources = context.database.select({ key: sourceConnection.key }).from(sourceConnection)
		.where(inArray(sourceConnection.provider, ["added", "openscholar"]));
	const rows = keys.size ? await context.database.selectDistinctOn([item.key], { key: item.key, snapshot: sourceSnapshot.payload, creators: item.creators })
		.from(item).leftJoin(sourceSnapshot, and(
			eq(sourceSnapshot.itemKey, item.key), inArray(sourceSnapshot.sourceConnectionKey, sources),
			sql`${sourceSnapshot.payload} ? 'verifiedAuthors'`,
		))
		.where(inArray(item.key, [...keys.values()]))
		.orderBy(item.key, desc(sourceSnapshot.fetchedAt), sourceSnapshot.sourceConnectionKey) : [];
	const byItem = new Map(rows.map((row) => [row.key, row]));
	return new Map([...keys].map(([recordKey, key]) => [recordKey, byItem.get(key)]));
}

/** Remember both picker links and explicit removals, even when the next lookup agrees with an editor. */
function editorialNames(creators: AdminCreator[], previous: Byline) {
	const names = new Set(previous.filter((entry) => entry.editorial).map((entry) => entry.name));
	for (const creator of creators) {
		if (!creator.name || automaticLink(creator, previous)) continue;
		const removed = previous.some((entry) => entry.name === creator.name && entry.id);
		if (creator.authorProfileId || creator.indexId || removed) names.add(creator.name);
	}
	return names;
}

const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

function protectEditorialChoices(byline: Byline, manual: Set<string>) {
	return byline.map((entry) => manual.has(entry.name) ? { ...entry, id: null, editorial: true as const } : entry);
}

function cachedLinks(report: LiveOpenscholarReport, manual: Set<string>, previous?: Evidence): ReportLinks {
	if (!previous) return {};
	const byline = protectEditorialChoices(previous.byline, manual);
	const saved = { ...previous, byline };
	const fresh = saved.version === report.version && (saved.retryAt === null || saved.retryAt > Date.now());
	return { previous: saved, current: fresh ? saved : undefined };
}

function completedCheck(version: string, checked: Byline, manual: Set<string>): Evidence {
	const byline = protectEditorialChoices(checked, manual);
	const missing = byline.some((entry) => !entry.id && !entry.editorial);
	return { byline, version, retryAt: missing ? Date.now() + RETRY_AFTER_MS : null };
}

function bylineState(prior: { snapshot: Record<string, unknown> | null; creators: AdminCreator[] | null } | undefined, report: LiveOpenscholarReport) {
	const snapshot = prior?.snapshot;
	const previous = snapshot?.doi === report.doi && snapshot.key === report.key ? evidence.safeParse(snapshot.verifiedAuthors).data : undefined;
	const manual = editorialNames(prior?.creators ?? [], previous?.byline ?? []);
	const entry = cachedLinks(report, manual, previous);
	return { entry, manual };
}

/** Keep the last completed check through an outage, including its own version so a correction retries. */
export async function reportLinks(context: SourceAdapterContext, batch: Live[], options: OpenAlexSourceOptions) {
	const links = new Map<string, ReportLinks>();
	const current = batch.filter(({ report }) => report.authors.some((author) => author.organisation !== undefined));
	if (!current.length) return links;
	const snapshots = await previousBylines(context, current);
	const key = await context.credentialResolver?.(context.sourceConnection.key).catch(() => null);
	if (!key) console.warn("[reports] profile index credential unavailable, retrying next sync", { source: context.sourceConnection.key });
	const client = key ? new OpenAlexClient({ apiKey: key, fetch: options.fetch, sleep: options.sleep }) : null;
	for (const { report, recordKey } of current) {
		const { entry, manual } = bylineState(snapshots.get(recordKey), report);
		links.set(recordKey, entry);
		if (entry.current || !key || !client) continue;
		await context.heartbeat();
		try {
			const checked = await checkByline(report, client, key, options.fetch);
			entry.current = completedCheck(report.version, checked, manual);
		} catch (error) {
			console.warn("[reports] author lookup incomplete, retrying next sync", { report: report.key, error: error instanceof Error ? error.message : "unavailable" });
		}
	}
	return links;
}

async function checkByline(report: LiveOpenscholarReport, client: OpenAlexClient, key: string, request?: typeof fetch) {
	const needsWork = report.authors.some((author) => !author.organisation && !author.orcid);
	const published = needsWork ? authorsOf((await client.worksByDoi([report.doi])).get(report.doi)) : new Set<string>();
	const rows = await mapWithConcurrency(report.authors, 4, (author) => candidatesFor(author, key, request));
	const matched = report.authors.map((author, index) => {
		const candidates = rows[index]!;
		const id = confirmedAuthor(author, candidates, published);
		return { name: author.name.trim(), id, organisation: !!author.organisation };
	});
	await checkCoauthors(client, report, matched, rows);
	// Two different byline positions pointing at the same profile need a human decision.
	const ids = matched.map((entry) => entry.id);
	for (const entry of matched) if (ids.indexOf(entry.id) !== ids.lastIndexOf(entry.id)) entry.id = null;
	return matched;
}

/** Only an independently verified co-author can corroborate an exact name. A second possible match stays unresolved. */
async function checkCoauthors(client: OpenAlexClient, report: LiveOpenscholarReport, matched: Byline, rows: z.infer<typeof candidate>[][]) {
	const anchor = matched.find((entry, i) => entry.id && !entry.organisation && report.authors[i]!.orcid);
	if (!anchor?.id) return;
	const left = report.authors.flatMap((author, i) => !author.orcid && !author.organisation && !matched[i]!.id && rows[i]!.length ? [i] : []);
	if (!left.length) return;
	const history = await client.works({ filter: `authorships.author.id:${anchor.id}` }, "*", 50);
	const coauthors = new Set<string>();
	for (const work of history.results) {
		const ids = authorsOf(work);
		if (ids.has(anchor.id)) for (const id of ids) if (id !== anchor.id) coauthors.add(id);
	}
	for (const i of left) matched[i]!.id = confirmedAuthor(report.authors[i]!, rows[i]!, coauthors);
}
