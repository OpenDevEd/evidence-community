import { createHash } from "node:crypto";
import { OpenScholarServiceError, reportsByDoi, type OpenScholarService } from "@/lib/openscholar-service";

import type { SourceAdapterContext, SourceSyncResult } from "../adapter";
import { saveSourceDisplayName } from "../display-name";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { sourceRecordIssue } from "@opendeved/evidence-library-core";

import { workIdOf } from "@/lib/admin/added-papers-service";

import { OPENALEX_MAX_IDS_PER_FILTER, OpenAlexClient } from "../openalex/client";
import { openAlexIdStream } from "../openalex/id-stream";
import { openAlexWorksConfigSchema } from "../openalex/schema";
import {
	openAlexWorksAreDue,
	savedOpenAlexWorksVersion,
	syncOpenAlexWorks,
	withdrawOpenAlexWorks,
	type OpenAlexSourceOptions,
} from "../openalex/sync";
import { OpenScholarCollectionGoneError, readOpenScholarCollection } from "./client";
import { doiRecordsOf, syncDoiRecords, withdrawDoiRecords, type RecordByDoi } from "./doi-records";
import { doiRecordKey } from "./record-keys";
import { keepReports } from "./report-records";

export type OpenScholarSourceOptions = OpenAlexSourceOptions & {
	service: OpenScholarService;
	/** The DOI lookup a paper OpenAlex doesn't have is made from; without it, such a paper is only listed. */
	recordByDoi?: RecordByDoi;
};

function goneCode(error: unknown) {
	if (!(error instanceof OpenScholarServiceError)) return null;
	if (error.code === "owner_left") return "owner_left" as const;
	return error.code === "collection_not_found" ? ("not_found" as const) : null;
}

/**
 * Follows one OpenScholar collection. Every sweep asks whether it changed,
 * which costs one small request; a change imports it again, and a collection
 * the library lost access to has its works withdrawn.
 */
export async function syncOpenScholarCollection(
	context: SourceAdapterContext,
	options: OpenScholarSourceOptions,
): Promise<SourceSyncResult> {
	const connection = context.sourceConnection;
	const config = openAlexWorksConfigSchema.parse(connection.config);
	const collectionId = connection.externalScopeKey!;
	const read = async (knownVersion: string | null) => {
		try {
			return await readOpenScholarCollection(options.service, collectionId, knownVersion, { fetch: options.fetch });
		} catch (error) {
			const gone = goneCode(error);
			if (!gone) throw error;
			// Before the works: withdrawing them resets the cursor the DOI records are withdrawn against.
			await withdrawDoiRecords(context, options);
			await withdrawOpenAlexWorks(context);
			throw new OpenScholarCollectionGoneError(gone, collectionId);
		}
	};
	// The saved scan's version is the collection's, with the works its DOIs resolved to after it; Openscholar knows only
	// the collection's.
	const saved = savedOpenAlexWorksVersion(connection.syncCursor);
	let collection = await read(saved?.split(RESOLVED)[0] ?? null);
	await saveSourceDisplayName(context.database, connection, async () => collection.name);
	if (collection.unchanged) {
		const due = openAlexWorksAreDue(connection.syncCursor, { version: saved ?? collection.version, downloadPdfs: config.downloadPdfs }, new Date(), options.libraryId);
		if (!due) {
			await followReports(context, options);
			return { unchanged: true, version: collection.version };
		}
		collection = await read(null);
		if (collection.unchanged) throw new Error(`Openscholar collection ${collectionId} answered without its items`);
	}
	// Openscholar is asked first, once for all of them: a report published there is in neither OpenAlex nor the DOI
	// lookup until its deposit is indexed, and its record stays Openscholar's when they have it.
	// An entry that names an OpenAlex work beside its DOI is asked about too: a report OpenAlex has indexed is still
	// Openscholar's record here, under its DOI, and its OpenAlex work isn't imported beside it.
	const reports = await reportsByDoi(options.service, [...new Set([...collection.dois, ...collection.doiWorks.map(([doi]) => doi)])], { fetch: options.fetch });
	const reportWorks = new Set(collection.doiWorks.flatMap(([doi, work]) => (reports.has(doi) ? [work] : [])));
	const dois = [...new Set([...collection.dois, ...collection.doiWorks.flatMap(([doi]) => (reports.has(doi) ? [doi] : []))])];
	// A paper with only a DOI is found on OpenAlex by it; the ones OpenAlex doesn't have are listed as issues.
	const byDoi = await worksForDois(context, dois.filter((doi) => !reports.has(doi)), options);
	// One OpenAlex doesn't have is made from its DOI; the ones nothing finds are listed as issues.
	// A record made from a DOI becomes its work's once OpenAlex has the DOI, or once the collection names the work itself.
	const works = new Map([...collection.doiWorks, ...byDoi].filter(([doi]) => !reports.has(doi)));
	const recorded = await syncDoiRecords(context, { dois, works, recordByDoi: options.recordByDoi, reports }, options);
	await listMissing(context, dois.filter((doi) => !byDoi.has(doi) && !recorded.has(doi)));
	const ids = [...new Set([...collection.openAlexIds.filter((id) => !reportWorks.has(id)), ...byDoi.values()])].sort();
	// A DOI OpenAlex finds since changes the works without changing the collection: a scan saved over the old list
	// isn't resumed over the new one.
	const version = byDoi.size ? `${collection.version}${RESOLVED}${createHash("sha256").update(ids.join(",")).digest("hex").slice(0, 16)}` : collection.version;
	const result = await syncOpenAlexWorks(context, openAlexIdStream(ids, version, config.downloadPdfs), options);
	return { ...result, unresolved: collection.unresolved + dois.length - byDoi.size - recorded.size };
}

/**
 * With the collection unchanged, its reports can still have changed on Openscholar: one small request asks about the
 * DOIs the source holds records of, so a correction or a withdrawal reaches the library on the next sweep.
 * ponytail: a report reinstated after a withdrawal comes back when the collection is next read whole, not here.
 */
async function followReports(context: SourceAdapterContext, options: OpenScholarSourceOptions) {
	const records = await doiRecordsOf(context);
	if (!records.size) return;
	const reports = await reportsByDoi(options.service, [...records.keys()], { fetch: options.fetch });
	await keepReports(context, [...reports].map(([doi, report]) => ({ recordKey: doiRecordKey(doi), itemKey: records.get(doi), report })), options);
}

/** The OpenAlex works these DOIs name, by DOI: those OpenAlex has. */
async function worksForDois(context: SourceAdapterContext, dois: readonly string[], options: OpenScholarSourceOptions) {
	const found = new Map<string, string>();
	const apiKey = await context.credentialResolver?.(context.sourceConnection.key);
	// Without a key the works can't be read either: the sync that follows says so.
	if (!dois.length || !apiKey) return found;
	const client = new OpenAlexClient({ apiKey, fetch: options.fetch, sleep: options.sleep });
	for (let at = 0; at < dois.length; at += OPENALEX_MAX_IDS_PER_FILTER) {
		const works = await client.worksByDoi(dois.slice(at, at + OPENALEX_MAX_IDS_PER_FILTER));
		for (const [doi, work] of works) found.set(doi, workIdOf(work) ?? "");
	}
	return new Map([...found].filter(([, id]) => id));
}

/**
 * Lists on the source's report each DOI OpenAlex doesn't have yet, and clears the ones it found since or that left the
 * collection. Each sync looks for them again.
 */
async function listMissing(context: SourceAdapterContext, dois: readonly string[]) {
	const key = context.sourceConnection.key;
	const keys = dois.map(doiRecordKey);
	await context.database.transaction(async (transaction) => {
		await transaction
			.delete(sourceRecordIssue)
			.where(and(eq(sourceRecordIssue.sourceConnectionKey, key), eq(sourceRecordIssue.code, MISSING_CODE), keys.length ? notInArray(sourceRecordIssue.sourceRecordKey, keys) : sql`true`));
		if (!keys.length) return;
		const now = new Date();
		// A statement holds 65,535 parameters, six an issue.
		for (let at = 0; at < dois.length; at += ISSUES_PER_INSERT) {
			await transaction
				.insert(sourceRecordIssue)
				.values(dois.slice(at, at + ISSUES_PER_INSERT).map((doi) => ({ sourceConnectionKey: key, sourceRecordKey: doiRecordKey(doi), code: MISSING_CODE, message: `Neither OpenAlex nor the DOI lookup finds ${doi} yet, so it isn't in the library. Each sync looks for it again.`, createdAt: now, updatedAt: now })))
				.onConflictDoNothing();
		}
	});
}

/** Between the collection's version and its resolved works' in a scan's version. */
const RESOLVED = "~";

/** Missing papers one insert lists. */
const ISSUES_PER_INSERT = 5_000;

/** The issue code of a collection paper OpenAlex doesn't have. */
const MISSING_CODE = "doi_not_on_openalex";
