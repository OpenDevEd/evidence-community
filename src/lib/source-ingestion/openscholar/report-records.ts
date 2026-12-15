import { itemSourceLink } from "@opendeved/evidence-library-core";
import { and, eq, inArray, like, notExists, notLike, sql } from "drizzle-orm";

import { itemFilePublication, sourceFileCleanup } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { itemFieldOverride } from "@/db/schema/topics";
import { NATIVE_SOURCE_CONNECTION_KEY } from "@/lib/admin/constants";
import { unpublishNativeItemWithOutcome } from "@/lib/admin/native-item-service";
import { keptUnpublished } from "@/lib/admin/source-fields";
import { reportsByDoi, type LiveOpenscholarReport, type OpenScholarService, type OpenscholarReport } from "@/lib/openscholar-service";

import type { SourceAdapterContext } from "../adapter";
import type { JsonValue } from "../batch-schema";
import { mapWithConcurrency } from "@/lib/map-with-concurrency";

import { itemUpsertSchema, MAX_INSTITUTION_FACTS } from "../batch-schema";
import { chunkValues } from "@/lib/chunk-values";
import { reportInstitutionFacts } from "@/lib/openscholar-report";
import { OpenAlexClient } from "../openalex/client";
import { locateInstitutions } from "../openalex/institution-locations";
import { inUnchangedSource, withdrawSourceRecords } from "../openalex/reconciliation";
import { writeChunks, type OpenAlexSourceOptions } from "../openalex/sync";
import { writeSourceIngestionBatch } from "../transactional-writer";
import { PDF_RECORD, SUPPLEMENT_RECORD, reportPdfRecordKey, reportSupplementRecordKey, reportSupplementsPrefix } from "./record-keys";
import { reportLinks, type ReportLinks } from "./report-authors";
import { reportSourceItems } from "./report-record";

/** The source's configuration and cursor as this sync read them: a change it writes holds only while they stand. */
export const asRead = (context: SourceAdapterContext) => ({
	sourceConnectionKey: context.sourceConnection.key,
	configuration: context.sourceConnection.config as Record<string, unknown>,
	cursor: (context.sourceConnection.syncCursor ?? {}) as Record<string, JsonValue>,
	sourceSyncRunId: context.run?.id,
});

/** A report this source holds or is about to: the key its record has in the source, and its record once it has one. */
export type HeldReport = { recordKey: string; itemKey?: string; report: OpenscholarReport };
type LiveHeldReport = HeldReport & { report: LiveOpenscholarReport };

/** Skip downloads for unpublished parents. The writer checks again under the item locks. */
async function unpublishedParents(context: SourceAdapterContext, batch: readonly LiveHeldReport[]) {
	const keys = batch.flatMap(({ itemKey, report }) => itemKey && (report.pdfUrl || report.supplements?.length) ? [itemKey] : []);
	if (!keys.length) return new Set<string>();
	const rows = await context.database
		.select({ key: item.key, deleted: item.deleted, override: itemFieldOverride.value })
		.from(itemFieldOverride)
		.innerJoin(item, eq(item.key, itemFieldOverride.itemKey))
		.where(and(eq(itemFieldOverride.field, "deleted"), inArray(itemFieldOverride.itemKey, keys)));
	return new Set(rows.filter((row) => keptUnpublished(row, row.override)).map((row) => row.key));
}

/**
 * Keeps a source's Openscholar Reports as Openscholar has them now (OpenDevEd/new-el#814). A live report is written as
 * its record, with its PDF hosted here as an OpenAlex work's is, cover and full text included: one already held and
 * unchanged costs nothing, and a corrected one replaces what was held. A PDF that can't be had yet stays linked from
 * Openscholar, with an issue that says why, and is tried again on the next sync. A withdrawn report's record is
 * withdrawn as a scan withdraws a work, so an edited one stays with an issue that says why, and its hosted PDF is
 * deleted: Openscholar took it down.
 */
export async function keepReports(context: SourceAdapterContext, held: readonly HeldReport[], options: OpenAlexSourceOptions) {
	if (!held.length) return;
	// The PDF stage hosts a report's PDF: downloaded from Openscholar once, and kept while its address stays the same.
	// Every runtime gives a source one (runtime.ts).
	const pdfs = options.attachmentProcessor;
	if (!pdfs) throw new Error("A source that holds Openscholar Reports needs the PDF stage to host their PDFs");
	const live = held.filter((row): row is LiveHeldReport => row.report.state === "live");
	let placed = false;
	try {
		for (let at = 0; at < live.length; at += REPORTS_PER_BATCH) {
			const batch = live.slice(at, at + REPORTS_PER_BATCH);
			const unpublished = await unpublishedParents(context, batch);
			const links = await reportLinks(context, batch, options);
			const items = batch.flatMap(({ recordKey, itemKey, report }) =>
				reportSourceItems(report, recordKey, !itemKey || !unpublished.has(itemKey)),
			).map((record) => itemUpsertSchema.parse(record));
			for (const record of items) {
				const entry = links.get(record.sourceRecordKey);
				const checked = entry?.current ?? entry?.previous;
				if (checked) record.raw.verifiedAuthors = checked;
			}
			// A report's PDF is hosted here; its supplements stay linked from Openscholar.
			await mapWithConcurrency(items.flatMap((record, index) => (record.file && record.sourceRecordKey.startsWith(PDF_RECORD) ? [index] : [])), PDFS_AT_ONCE, async (index) => {
				await context.heartbeat();
				items[index] = await pdfs(items[index]!, context.sourceConnection.key);
			});
			// A PDF carries its text, so a batch is split by its size, as a scan's page is; the institutions its reports'
			// affiliations name go with it.
			const chunks = writeChunks(items);
			const facts = chunkValues(reportInstitutionFacts(batch.map(({ report }) => report)), MAX_INSTITUTION_FACTS);
			for (let at = 0; at < Math.max(chunks.length, facts.length); at++) await writeReports(context, links, chunks[at] ?? [], facts[at] ?? []);
			placed ||= facts.length > 0;
		}
		const withdrawn = held.filter(({ report, itemKey }) => report.state === "withdrawn" && itemKey);
		if (withdrawn.length) await withdrawReports(context, withdrawn);
		await withholdReportPdfs(context, live);
		await dropLeftSupplements(context, live);
		await removeLeftReportFiles(context);
		if (placed) await placeInstitutions(context, options);
	} finally {
		// Files a write replaced or deleted, and ones staged for a write that failed or never came. Left queued if this
		// fails, for the next sync.
		await pdfs.flushCleanup(context.sourceConnection.key).catch((error: unknown) => {
			console.error("[reports] couldn't clean up report PDFs' files", { sourceConnectionKey: context.sourceConnection.key, error: String(error) });
		});
	}
}

/**
 * Reports this community still shows that no active source follows: a removed source's records stay, and so does one
 * whose only other source let it go. Openscholar is asked about them every sweep, so a report withdrawn there is taken
 * down here with its stored files, as one a source follows is.
 * ponytail: only a withdrawal reaches such a record; a correction does once a source holds it again.
 */
export async function followOrphanedReports(context: SourceAdapterContext, options: OpenAlexSourceOptions & { service?: OpenScholarService }) {
	if (!options.service) return;
	try {
		await takeDownWithdrawnOrphans(context, options.service, options.fetch);
	} finally {
		// Every sweep, so files whose cleanup failed are tried again even once nothing is left to take down.
		await options.attachmentProcessor?.flushCleanup(context.sourceConnection.key).catch((error: unknown) => {
			console.error("[reports] couldn't clean up report PDFs' files", { sourceConnectionKey: context.sourceConnection.key, error: String(error) });
		});
	}
}

/**
 * Takes a withdrawn report's record off the community. Notes the team added under it are unpublished first, which the
 * record's own unpublish requires: a withdrawn report is public nowhere, and the team's additions stay, out of sight,
 * for an editor to restore with it.
 * ponytail: a file the team uploaded under it is unpublished from the admin (it may hold a Zenodo deposit), so it keeps
 * the record up, logged by the caller, until an editor takes it down.
 */
async function unpublishReport(database: SourceAdapterContext["database"], itemKey: string) {
	const added = await database
		.select({ key: item.key })
		.from(item)
		.where(and(eq(item.parentItem, itemKey), eq(item.sourceConnectionKey, NATIVE_SOURCE_CONNECTION_KEY), eq(item.deleted, 0), notExists(database.select({ one: sql`1` }).from(itemFilePublication).where(eq(itemFilePublication.itemKey, item.key)))));
	for (const { key } of added) await unpublishNativeItemWithOutcome(database, key);
	return await unpublishNativeItemWithOutcome(database, itemKey);
}

async function takeDownWithdrawnOrphans(context: SourceAdapterContext, service: OpenScholarService, fetch: typeof globalThis.fetch | undefined) {
	// Keep the payload conditions aligned with sourceSnapshot_live_report_idx (migration 0116).
	const orphans = await context.database.execute<{ itemKey: string; doi: string }>(sql`
		SELECT DISTINCT i.key AS "itemKey", snapshot.payload ->> 'doi' AS doi
		FROM "item" i JOIN "sourceSnapshot" snapshot ON snapshot."itemKey" = i.key
		WHERE i.deleted = 0 AND snapshot.payload ? 'pageUrl' AND snapshot.payload ->> 'state' = 'live'
			AND NOT EXISTS (SELECT 1 FROM "itemSourceLink" link JOIN "sourceConnection" c ON c.key = link."sourceConnectionKey"
				WHERE link."itemKey" = i.key AND NOT link."remoteDeleted" AND c.status <> 'removed')`);
	if (!orphans.rows.length) return;
	const reports = await reportsByDoi(service, [...new Set(orphans.rows.map((row) => row.doi))], { fetch });
	const withdrawn = orphans.rows.filter((row) => reports.get(row.doi)?.state === "withdrawn").map((row) => row.itemKey);
	// Live, but with a PDF Openscholar no longer gives this community: the record stays, its PDF goes.
	const withheld = orphans.rows.filter((row) => { const report = reports.get(row.doi); return report?.state === "live" && !report.pdfUrl; }).map((row) => row.itemKey);
	// Supplements Openscholar no longer offers with a live one, and every one of a withdrawn one.
	const offered = new Map(orphans.rows.map((row) => { const report = reports.get(row.doi); return [row.itemKey, new Set(report?.state === "live" ? (report.supplements ?? []).map((supplement) => reportSupplementRecordKey(row.doi, supplement.id)) : [])] as const; }));
	const supplements = await reportChildren(context.database, orphans.rows.map((row) => row.itemKey), SUPPLEMENT_RECORD);
	// Only a report Openscholar answered as live is reconciled: one it said nothing of keeps what it has.
	const liveOrphans = new Set(orphans.rows.filter((row) => reports.get(row.doi)?.state === "live").map((row) => row.itemKey));
	const leftSupplements = supplements.filter((child) => child.deleted === 0 && liveOrphans.has(child.parent!) && !offered.get(child.parent!)?.has(child.recordKey)).map((child) => child.key);
	if (!withdrawn.length && !withheld.length && !leftSupplements.length) return;
	// Only the reports' own PDFs and supplements: an attachment the team uploaded is the team's, and goes with its record's unpublish.
	const children = [...(await reportPdfChildren(context.database, [...withdrawn, ...withheld])), ...supplements.filter((child) => withdrawn.includes(child.parent!))];
	await inUnchangedSource(context.database, asRead(context), (transaction) => removeHostedPdfs(transaction, context.sourceConnection.key, children.filter((child) => child.recordKey.startsWith(PDF_RECORD)).map((child) => child.key)));
	const takenDown: string[] = [];
	for (const itemKey of [...withdrawn, ...children.filter((child) => child.deleted === 0 && withheld.includes(child.parent!) && child.recordKey.startsWith(PDF_RECORD)).map((child) => child.key), ...leftSupplements]) {
		await unpublishReport(context.database, itemKey).then(
			() => takenDown.push(itemKey),
			(error: unknown) => console.error("[reports] couldn't take down a withdrawn report no source follows", { itemKey, error: String(error) }),
		);
	}
	// The unpublish is remembered as the team's own deletion, which no source undoes. This one is Openscholar's: forgotten,
	// so the report comes back if it is reinstated and a source takes it again. Children the team had hidden keep theirs.
	const marked = [...takenDown, ...children.filter((child) => child.deleted === 0 && takenDown.includes(child.parent!)).map((child) => child.key)];
	if (takenDown.length) await context.database.delete(itemFieldOverride).where(and(inArray(itemFieldOverride.itemKey, marked), eq(itemFieldOverride.field, "deleted")));
}

/**
 * Where OpenAlex places the institutions a report's affiliations name, as a scan places its works': the map needs it.
 * Only those not placed yet are asked about. A failure leaves them for the next sync; the reports are all in.
 */
async function placeInstitutions(context: SourceAdapterContext, options: OpenAlexSourceOptions) {
	const apiKey = await context.credentialResolver?.(context.sourceConnection.key).catch(() => null);
	if (!apiKey) return;
	const client = new OpenAlexClient({ apiKey, fetch: options.fetch, sleep: options.sleep });
	await locateInstitutions(context.database, (ids) => client.institutionLocations(ids), context.heartbeat).catch((error: unknown) => {
		console.warn("[reports] couldn't place the institutions reports name; the next sync tries again", { source: context.sourceConnection.key, error: String(error) });
	});
}

/** Reports' PDFs downloaded at once: they all come from Openscholar. */
const PDFS_AT_ONCE = 4;

async function writeReports(context: SourceAdapterContext, links: Map<string, ReportLinks>, items: readonly unknown[], institutionCountries: readonly unknown[] = []) {
	const { cursor } = asRead(context);
	await writeSourceIngestionBatch(context.database, {
		sourceConnectionKey: context.sourceConnection.key,
		expectedConfiguration: context.sourceConnection.config,
		// The source's own cursor stays as it is: these records are outside its scan.
		expectedCursor: cursor,
		nextCursor: cursor,
		// v3: generated PDF names and verified profile links.
		mappingProfileVersion: "openscholar-report-v3",
		sourceSyncRunId: context.run?.id,
		fetchedAt: new Date(),
		items,
		collections: [],
		institutionCountries,
	}, links);
}

async function withdrawReports(context: SourceAdapterContext, withdrawn: readonly HeldReport[]) {
	const pdfs = await reportPdfItems(context, withdrawn.map(({ report }) => report.doi));
	const supplements = (await heldSupplements(context, withdrawn.map(({ report }) => report.doi))).map((row) => row.itemKey);
	await takeDown(context, [...withdrawn.map(({ itemKey }) => itemKey!), ...pdfs, ...supplements], pdfs, "This edited record's report was withdrawn on Openscholar.");
}

/**
 * The source's live records whose keys start with `start`, each with its key, leaving out those that start with any of
 * `not`.
 */
export function heldRecords(context: SourceAdapterContext, start: string, ...not: string[]) {
	return context.database
		.select({ itemKey: itemSourceLink.itemKey, recordKey: itemSourceLink.sourceRecordKey })
		.from(itemSourceLink)
		.where(and(eq(itemSourceLink.sourceConnectionKey, context.sourceConnection.key), startsWith(itemSourceLink.sourceRecordKey, start), ...not.map((prefix) => notLike(itemSourceLink.sourceRecordKey, `${literal(prefix)}%`)), eq(itemSourceLink.remoteDeleted, false)));
}

/** A key that starts with `start`, taken as written: a DOI's `_` or `%` matches only itself. */
const startsWith = (column: typeof itemSourceLink.sourceRecordKey, start: string) => like(column, `${literal(start)}%`);
/** Text for a LIKE pattern that matches only itself (PostgreSQL's escape is the backslash). */
const literal = (text: string) => text.replace(/[\\%_]/gu, (char) => `\\${char}`);

/** The supplement records this source holds of these DOIs' reports, each with its key. One query a report: a sync has few. */
async function heldSupplements(context: SourceAdapterContext, dois: readonly string[]) {
	return (await Promise.all(dois.map((doi) => heldRecords(context, reportSupplementsPrefix(doi))))).flat();
}

/** The items that are these DOIs' reports' supplements in this source: they leave with their report. */
export async function reportSupplementItems(context: SourceAdapterContext, dois: readonly string[]) {
	return (await heldSupplements(context, dois)).map((row) => row.itemKey);
}

/**
 * Takes down the supplements of live reports Openscholar no longer offers this community: one its author removed, or
 * a file once the report's files are held back. Withdrawn as a scan withdraws a work, so it comes back if offered again.
 */
async function dropLeftSupplements(context: SourceAdapterContext, live: readonly LiveHeldReport[]) {
	const offered = new Set(live.flatMap(({ report }) => (report.supplements ?? []).map((supplement) => reportSupplementRecordKey(report.doi, supplement.id))));
	// Under the report's record, whichever source brought them: a supplement another source added is the report's too.
	const parents = [...new Set([...live.flatMap(({ itemKey }) => (itemKey ? [itemKey] : [])), ...(await heldParents(context, live.filter(({ itemKey }) => !itemKey).map(({ recordKey }) => recordKey)))])];
	const left = (await reportChildren(context.database, parents, SUPPLEMENT_RECORD)).filter((child) => !offered.has(child.recordKey)).map((child) => child.key);
	if (left.length) await takeDown(context, [...new Set(left)], [], LEFT_NOTE);
}

/** The records this source holds under these keys, by their item: a report taken up in this sync has its record only now. */
async function heldParents(context: SourceAdapterContext, recordKeys: readonly string[]) {
	if (!recordKeys.length) return [];
	const rows = await context.database.select({ itemKey: itemSourceLink.itemKey }).from(itemSourceLink).where(and(eq(itemSourceLink.sourceConnectionKey, context.sourceConnection.key), inArray(itemSourceLink.sourceRecordKey, [...recordKeys])));
	return rows.map((row) => row.itemKey);
}

const LEFT_NOTE = "This edited supplement's report no longer offers it on Openscholar.";

/**
 * Takes down the PDFs of live reports Openscholar no longer gives this community: one kept private or under an
 * embargo, or one whose licence lets only Openscholar's readers have it without its author agreeing for this
 * community. Its hosted copy is deleted and its record withdrawn as a withdrawn report's is, so it comes back when
 * Openscholar offers it again.
 */
async function withholdReportPdfs(context: SourceAdapterContext, live: readonly LiveHeldReport[]) {
	const withheld = live.filter(({ report }) => !report.pdfUrl);
	// A report this source took up in this sync has its record only now, maybe one another source made first.
	const fresh = withheld.filter(({ itemKey }) => !itemKey).map(({ recordKey }) => recordKey);
	const found = fresh.length
		? await context.database
				.select({ itemKey: itemSourceLink.itemKey })
				.from(itemSourceLink)
				.where(and(eq(itemSourceLink.sourceConnectionKey, context.sourceConnection.key), inArray(itemSourceLink.sourceRecordKey, fresh)))
		: [];
	const parents = [...withheld.flatMap(({ itemKey }) => (itemKey ? [itemKey] : [])), ...found.map((row) => row.itemKey)];
	// Whichever source hosted them: a PDF one source brought stays this record's when another follows it now.
	const pdfs = (await reportPdfChildren(context.database, parents)).filter((child) => child.deleted === 0).map((child) => child.key);
	if (pdfs.length) await takeDown(context, pdfs, pdfs, WITHHELD_NOTE);
}

const WITHHELD_NOTE = "This edited PDF's report no longer lets this community have its file on Openscholar.";

/** A report record's own PDFs, the ones Openscholar gave under any source: an attachment the team uploaded is the team's. */
const reportPdfChildren = (database: SourceAdapterContext["database"], parents: readonly string[]) => reportChildren(database, parents, PDF_RECORD);

/** A report record's children Openscholar gave under any source whose record keys start with `kind`: its PDF, or its supplements. */
function reportChildren(database: SourceAdapterContext["database"], parents: readonly string[], kind: string) {
	if (!parents.length) return Promise.resolve([]);
	return database
		.selectDistinct({ key: item.key, parent: item.parentItem, deleted: item.deleted, recordKey: itemSourceLink.sourceRecordKey })
		.from(item)
		.innerJoin(itemSourceLink, and(eq(itemSourceLink.itemKey, item.key), startsWith(itemSourceLink.sourceRecordKey, kind)))
		.where(inArray(item.parentItem, [...parents]));
}

/** Takes these records down with the hosted files of the PDFs among them: public nowhere, until Openscholar gives them again. */
async function takeDown(context: SourceAdapterContext, keys: readonly string[], pdfs: readonly string[], note: string) {
	// The files go first, refused like the withdrawal if the source changed meanwhile. Should the withdrawal then fail,
	// its records still hold the source's links, so the next sync withdraws them again.
	await inUnchangedSource(context.database, asRead(context), (transaction) => removeHostedPdfs(transaction, context.sourceConnection.key, pdfs));
	await withdrawSourceRecords(context.database, asRead(context), [...keys], note);
	// A scan's withdrawal leaves an edited record public, and one another source still holds. A report withdrawn on
	// Openscholar is public nowhere: what is still live is unpublished, which keeps the team's edits out of sight
	// with the record, for an editor to restore if the report is reinstated.
	const stillPublic = await context.database.select({ key: item.key }).from(item).where(and(inArray(item.key, keys), eq(item.deleted, 0)));
	// Attachments first: a record with a public child isn't unpublished.
	const pdfKeys = new Set(pdfs);
	for (const { key } of [...stillPublic].sort((a, b) => Number(pdfKeys.has(b.key)) - Number(pdfKeys.has(a.key)))) {
		await unpublishReport(context.database, key).catch((error: unknown) => {
			console.error("[reports] couldn't unpublish a withdrawn report's record", { itemKey: key, error: String(error) });
		});
	}
	// An unpublish is remembered as the team's own deletion, which a source never undoes. This one is Openscholar's:
	// forgotten here, the record and its PDF come back when the report is reinstated, the team's edits with them.
	// Only for what this withdrawal unpublished: a record or a PDF the team had unpublished itself wasn't public, and
	// keeps its deletion.
	if (stillPublic.length) await context.database.delete(itemFieldOverride).where(and(inArray(itemFieldOverride.itemKey, stillPublic.map(({ key }) => key)), eq(itemFieldOverride.field, "deleted")));
}

/**
 * Deletes the files of every report PDF whose record is deleted here: a report that left the community, by its
 * collection, by Added papers or with its source, takes its public copy with it, since a later withdrawal on Openscholar
 * no longer reaches a community that let it go. Asked every sync, so one that stopped half way is finished by the next.
 * An OpenAlex work's stored PDF stays for a work that comes back; a report's is downloaded again.
 */
export async function removeLeftReportFiles(context: SourceAdapterContext) {
	await inUnchangedSource(context.database, asRead(context), async (transaction) => {
		const rows = await transaction
			.selectDistinct({ itemKey: item.key })
			.from(item)
			.innerJoin(itemFilePublication, eq(itemFilePublication.itemKey, item.key))
			.innerJoin(itemSourceLink, eq(itemSourceLink.itemKey, item.key))
			.where(and(eq(item.deleted, 1), like(itemSourceLink.sourceRecordKey, `${PDF_RECORD}%`)));
		await removeHostedPdfs(transaction, context.sourceConnection.key, rows.map((row) => row.itemKey));
	});
}

/**
 * Deletes the files a withdrawn report's PDF holds here, whichever source hosted them: they are public, and Openscholar
 * took the report down. A reinstatement downloads the PDF again, since its record no longer has a file.
 */
async function removeHostedPdfs(transaction: Transaction, sourceConnectionKey: string, itemKeys: readonly string[]) {
	if (!itemKeys.length) return;
	const removed = await transaction
		.delete(itemFilePublication)
		.where(inArray(itemFilePublication.itemKey, [...itemKeys]))
		.returning({ objectPath: itemFilePublication.objectPath, coverObjectPath: itemFilePublication.coverObjectPath });
	const now = new Date();
	const paths = removed.flatMap((row) => [row.objectPath, row.coverObjectPath]);
	// Queued under this source, whose cleanup at the end of keepReports removes them.
	if (paths.length) {
		await transaction
			.insert(sourceFileCleanup)
			.values(paths.map((objectPath) => ({ sourceConnectionKey, objectPath, updatedAt: now })))
			.onConflictDoUpdate({ target: [sourceFileCleanup.sourceConnectionKey, sourceFileCleanup.objectPath], set: { attempts: 0, deadLetteredAt: null, lastError: null, updatedAt: now } });
	}
}

type Transaction = Parameters<Parameters<SourceAdapterContext["database"]["transaction"]>[0]>[0];

/** Live reports whose PDFs are processed together before they are written: each holds up to 1.5 MB of text. */
const REPORTS_PER_BATCH = 50;

/** The source's records that are the PDFs of these DOIs' reports: a report's PDF goes when its record does. */
export async function reportPdfItems(context: SourceAdapterContext, dois: readonly string[]) {
	const keys: string[] = [];
	// A statement holds 65,535 parameters.
	for (let at = 0; at < dois.length; at += 10_000) {
		const rows = await context.database
			.select({ itemKey: itemSourceLink.itemKey })
			.from(itemSourceLink)
			.where(and(eq(itemSourceLink.sourceConnectionKey, context.sourceConnection.key), inArray(itemSourceLink.sourceRecordKey, dois.slice(at, at + 10_000).map(reportPdfRecordKey)), eq(itemSourceLink.remoteDeleted, false)));
		keys.push(...rows.map((row) => row.itemKey));
	}
	return keys;
}
