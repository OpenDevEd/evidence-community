import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { item } from "@/db/schema/tables/item";
import { sourceSnapshot } from "@/db/schema/source";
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
	return matching.size === 1 && id && (!author.openalexId || idOf(author.openalexId) === id) ? id : null;
}

async function candidatesFor(author: Author, key: string, request?: typeof fetch) {
	const query: Record<string, string> = author.orcid && !author.organisation ? { filter: `orcid:${idOf(author.orcid)}` } : { search: author.name };
	const response = await openAlexGet(key, author.organisation ? "/institutions" : "/authors", { ...query, per_page: "50" }, { signal: AbortSignal.timeout(8000) }, request);
	if (!response.ok) throw new Error(`Profile lookup returned ${response.status}`);
	const body = await readBoundedResponse(response, 2_000_000, 5000, 8000);
	const { meta, results } = page.parse(JSON.parse(new TextDecoder().decode(body)));
	return meta.count > results.length ? [] : results;
}

const verified = z.array(z.object({ name: z.string(), id: z.string().regex(/^(?:OSA|A|I)\d{1,20}$/u).nullable(), organisation: z.boolean() }));
type Byline = z.infer<typeof verified>;
export type ReportLinks = { previous?: Byline; current?: Byline };
type Live = HeldReport & { report: LiveOpenscholarReport };

function automaticLink(creator: AdminCreator, prior?: Byline) {
	return creator.indexId && prior?.some((old) => old.id === creator.indexId && old.name === creator.name);
}

/** Only the report adapter supplies these matches. Arbitrary source metadata cannot supply a profile link. */
export function linkReportCreators<T extends AdminCreator>(creators: T[] | null | undefined, links?: ReportLinks) {
	if (!links || !creators) return creators;
	return creators.map((creator, i) => {
		const next = { ...creator };
		// Recheck a previous automatic match even if an ORCID was corrected without changing the name.
		// An editor's different link stays, and explicit creator field overrides still apply after this step.
		if (automaticLink(next, links.previous)) {
			delete next.indexId;
			delete next.organization;
		}
		const link = links.current?.[i];
		if (!link || next.name !== link.name || next.indexId || next.authorProfileId) return next;
		return { ...next, ...(link.organisation && { organization: true as const }), ...(link.id && { indexId: link.id }) };
	});
}

function authorsOf(record: unknown) {
	const work = authorships.safeParse(record);
	return new Set(work.data?.authorships.map(({ author }) => idOf(author?.id)).filter(Boolean));
}

async function previousBylines(context: SourceAdapterContext, keys: string[]) {
	const rows = keys.length ? await context.database.select({ key: item.key, payload: sourceSnapshot.payload, creators: item.creators })
		.from(item).leftJoin(sourceSnapshot, and(eq(sourceSnapshot.itemKey, item.key), eq(sourceSnapshot.sourceConnectionKey, context.sourceConnection.key)))
		.where(inArray(item.key, keys)) : [];
	return new Map(rows.map(({ key, payload, creators }) => [key, { snapshot: payload as Record<string, unknown> | null, creators }]));
}

// A pre-existing picker link can agree with a lookup. It still belongs to the editor, including after a correction.
function keepEditorialLinks(checked: Byline, creators: AdminCreator[] | null | undefined, previous?: Byline) {
	const manual = new Set(creators?.filter((creator) => creator.indexId && !automaticLink(creator, previous)).map((creator) => creator.indexId));
	return checked.map((entry) => entry.id && manual.has(entry.id) ? { ...entry, id: null } : entry);
}

function cachedLinks(prior: Record<string, unknown> | undefined, report: LiveOpenscholarReport): ReportLinks {
	const previous = verified.safeParse(prior?.verifiedAuthors).data;
	return { previous, current: prior?.version === report.version && prior.doi === report.doi ? previous : undefined };
}

/** Cache completed checks in the same source snapshot as the byline. Failed lookups are retried on the next sync. */
export async function reportLinks(context: SourceAdapterContext, batch: Live[], options: OpenAlexSourceOptions) {
	const links = new Map<string, ReportLinks>();
	const current = batch.filter(({ report }) => report.authors.some((author) => author.organisation !== undefined));
	if (!current.length) return links;
	const snapshots = await previousBylines(context, current.flatMap(({ itemKey }) => itemKey ?? []));
	const key = await context.credentialResolver?.(context.sourceConnection.key).catch(() => null);
	const client = key ? new OpenAlexClient({ apiKey: key, fetch: options.fetch, sleep: options.sleep }) : null;
	for (const { report, recordKey, itemKey } of current) {
		const prior = itemKey ? snapshots.get(itemKey) : undefined;
		const entry = cachedLinks(prior?.snapshot ?? undefined, report);
		links.set(recordKey, entry);
		if (entry.current || !key || !client) continue;
		await context.heartbeat();
		try {
			const checked = await checkByline(report, client, key, options.fetch);
			entry.current = keepEditorialLinks(checked, prior?.creators, entry.previous);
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
