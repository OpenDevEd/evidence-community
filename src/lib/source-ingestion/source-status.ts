import {
	itemSourceLink,
	outbox,
	sourceConnection,
	sourceRecordIssue,
	sourceSyncRun,
	sourceSyncState,
	type SourceProvider,
	type SourceSyncErrorCode,
} from "@opendeved/evidence-library-core";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	ne,
	notExists,
	notInArray,
	or,
	sql,
} from "drizzle-orm";

import type { Database } from "@/db/database-schema";
import { itemReading } from "@/db/schema/readings";
import { countScreeningGrades, readScreeningProgress, screeningStatuses, type ScreeningCounts, type ScreeningStatus } from "@/lib/readings/screening";
import { itemFilePublication } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { NATIVE_SOURCE_CONNECTION_KEY } from "@/lib/admin/constants";
import { PARENT_REQUIRED_ITEM_TYPES } from "@/lib/admin/item-fields";

import { SourceCredentialNotFoundError } from "./credentials";
import { OpenAlexApiError } from "./openalex/client";
import { OpenScholarCollectionGoneError } from "./openscholar/client";
import { OpenScholarServiceError } from "@/lib/openscholar-service";
import { ZoteroApiError } from "./zotero/client";
import { ZoteroSnapshotChangedError, ZoteroSnapshotTooLargeError } from "./zotero/connection";
import { isOpenAlexWorkProvider } from "@/lib/source-providers";

const PROVIDER_STATUS_CODES: Partial<Record<number, SourceSyncErrorCode>> = {
	401: "access_denied",
	403: "access_denied",
	404: "not_found",
	429: "rate_limited",
};

function providerErrorCode(error: ZoteroApiError | OpenAlexApiError): SourceSyncErrorCode {
	const { status } = error;
	// No status means the request never got an answer, even after retries.
	if (status === undefined || status >= 500) return "unavailable";
	if (status === 400 && error instanceof OpenAlexApiError) return "invalid_query";
	return PROVIDER_STATUS_CODES[status] ?? "internal";
}

/** Why an import failed, as a code each app can put in its own words. */
export function classifySourceError(error: unknown): SourceSyncErrorCode {
	if (error instanceof SourceCredentialNotFoundError) return "missing_key";
	if (error instanceof OpenScholarCollectionGoneError) return error.code;
	if (error instanceof OpenScholarServiceError) {
		if (error.status === null || error.status >= 500) return "unavailable";
		return PROVIDER_STATUS_CODES[error.status] ?? "internal";
	}
	if (error instanceof ZoteroSnapshotTooLargeError) return "too_large";
	// The group kept changing while it was read. The next sweep reads it again.
	if (error instanceof ZoteroSnapshotChangedError) return "interrupted";
	if (error instanceof ZoteroApiError || error instanceof OpenAlexApiError) {
		return providerErrorCode(error);
	}
	return "internal";
}

export type SourceStatusInput = {
	key: string;
	provider: SourceProvider;
	now: Date;
	/** The run holding the source's lease, if any. */
	activeRun: {
		startedAt: Date;
		leaseExpiresAt: Date;
		recordsDone: number;
		recordsTotal: number | null;
		/** Where this run picked up and when, for its own rate. */
		recordsFrom: number | null;
		recordsFromAt: Date | null;
		/** Set once the run adds PDFs: the records counts are then PDFs. */
		stage?: "pdfs" | null;
		pdfsMissed?: number | null;
	} | null;
	/** Set while the latest finished run failed, with whether it was adding PDFs then. */
	lastError: { code: SourceSyncErrorCode; details: string; at: Date; inPdfs?: boolean } | null;
	/** PDFs the source has published and those it could not download, when it has any. */
	pdfs: PdfCounts | null;
	lastSuccessAt: Date | null;
	/**
	 * Search work queued by this source's runs that still have some waiting.
	 * Done counts failed events too, so the bar can finish.
	 */
	search: {
		done: number;
		total: number;
		startedAt: Date;
		/** Waiting events queued before their run began adding PDFs: the records' own search update. */
		recordsWaiting: number;
	} | null;
	/** Search updates of this source's records that failed and wait for a retry. */
	searchFailed: number;
	/** The latest run that changed records. */
	lastChange: { records: number } | null;
	/** Null while it is not counted: during an import, when it changes all the time. */
	searchable: number | null;
	/** Open record issues by code. */
	issues: Record<string, number>;
};

/** PDFs added to a source's records, and those that could not be downloaded. */
export type PdfCounts = { added: number; missed: number };

type SourceStatusBase = {
	key: string;
	provider: SourceProvider;
	/** Null while the source imports, when it is not counted. */
	searchable: number | null;
	searchFailed: number;
	/** Null until a run has changed anything. */
	changed: number | null;
	lastSuccessAt: string | null;
	issues: Record<string, number>;
	/** Null for a source without PDFs. While PDFs are added, the counts of this run. */
	pdfs: PdfCounts | null;
	/** What screening found, from the database; null for a source that does not screen its records. */
	screening?: ScreeningStatus | null;
};

export type SourceStatus = SourceStatusBase &
	(
		| {
				state: "running";
				/** Records are imported and made searchable, then PDFs are added. */
				phase: "import" | "search" | "pdfs";
				done: number;
				/** Null when the source has not said how many records there are. */
				total: number | null;
				startedAt: string;
				minutesLeft: number | null;
		  }
		| {
				state: "failed";
				failure: { code: SourceSyncErrorCode; details: string; at: string };
				/** Set when the run stopped while adding PDFs: the records are all in. */
				failedIn?: "pdfs";
		  }
		| { state: "succeeded" }
		| { state: "idle" }
	);

// A rate from the first seconds of work swings too much to predict from.
const MIN_RATE_SAMPLE_MS = 5_000;

/** Time left at the rate measured from a starting point: how many were done then, and when. */
function minutesLeft(
	progress: { done: number; total: number | null },
	since: { done: number; at: Date } | null,
	now: Date,
) {
	if (progress.total === null || !since) return null;
	const progressed = progress.done - since.done;
	const elapsed = now.getTime() - since.at.getTime();
	if (progressed <= 0 || elapsed < MIN_RATE_SAMPLE_MS) return null;
	return Math.ceil(((progress.total - progress.done) * elapsed) / progressed / 60_000);
}

/**
 * Where one source stands. An import under way comes first, then a failed
 * last run, then search work still waiting from any earlier run, since the
 * worker starts a new, usually empty, run every minute.
 */
export function sourceStatus(input: SourceStatusInput): SourceStatus {
	const base: SourceStatusBase = {
		changed: input.lastChange?.records ?? null,
		issues: input.issues,
		key: input.key,
		lastSuccessAt: input.lastSuccessAt?.toISOString() ?? null,
		pdfs: input.pdfs,
		provider: input.provider,
		searchFailed: input.searchFailed,
		searchable: input.searchable,
	};
	const run = input.activeRun;
	if (run && run.leaseExpiresAt <= input.now) {
		// Stopped while adding PDFs: the records' search update, if still waiting, comes first.
		return (run.stage === "pdfs" ? recordsSearchStatus(base, input) : null) ?? expiredLeaseStatus(base, run);
	}
	if (run?.stage === "pdfs") return pdfStageStatus(base, run, input);
	// A run that has reported nothing may only be checking for changes, unless
	// it picks up one that a restart interrupted.
	if (run && (run.recordsDone > 0 || (run.recordsTotal ?? 0) > 0 || input.lastError?.code === "interrupted")) {
		return { ...base, ...runProgress(run, input.now), phase: "import" };
	}
	if (input.lastError) return lastErrorStatus(base, input, input.lastError);
	return searchStatus(base, input) ?? { ...base, state: input.lastSuccessAt ? "succeeded" : "idle" };
}

function expiredLeaseStatus(base: SourceStatusBase, run: NonNullable<SourceStatusInput["activeRun"]>): SourceStatus {
	return {
		...base,
		failure: {
			at: run.leaseExpiresAt.toISOString(),
			code: "interrupted",
			details: "SourceLeaseLostError: worker lease expired",
		},
		state: "failed",
		...(run.stage === "pdfs" ? { failedIn: "pdfs" as const } : {}),
	};
}

/** Stopped while adding PDFs: the records' search update, if still waiting, comes first. */
function lastErrorStatus(
	base: SourceStatusBase,
	input: SourceStatusInput,
	lastError: NonNullable<SourceStatusInput["lastError"]>,
): SourceStatus {
	return (lastError.inPdfs ? searchStatus(base, input) : null) ?? failedStatus(base, lastError);
}

function failedStatus(base: SourceStatusBase, lastError: NonNullable<SourceStatusInput["lastError"]>): SourceStatus {
	const { inPdfs, ...failure } = lastError;
	return {
		...base,
		failure: { ...failure, at: failure.at.toISOString() },
		state: "failed",
		...(inPdfs ? { failedIn: "pdfs" as const } : {}),
	};
}

function searchStatus(base: SourceStatusBase, input: SourceStatusInput): SourceStatus | null {
	const search = input.search;
	if (!search || search.done >= search.total) return null;
	return {
		...base,
		done: search.done,
		minutesLeft: minutesLeft(search, { at: search.startedAt, done: 0 }, input.now),
		phase: "search",
		startedAt: search.startedAt.toISOString(),
		state: "running",
		total: search.total,
	};
}

/** How far a run has got, and the time left at its own rate. */
function runProgress(run: NonNullable<SourceStatusInput["activeRun"]>, now: Date) {
	return {
		done: run.recordsDone,
		minutesLeft: minutesLeft(
			{ done: run.recordsDone, total: run.recordsTotal },
			run.recordsFrom === null || !run.recordsFromAt
				? null
				: { at: run.recordsFromAt, done: run.recordsFrom },
			now,
		),
		startedAt: run.startedAt.toISOString(),
		state: "running" as const,
		total: run.recordsTotal,
	};
}

/**
 * The search update of the records a run imported before adding their PDFs.
 * Search work a PDF stage queued, such as works OpenAlex added since the
 * import, does not take the place of the PDF progress.
 */
function recordsSearchStatus(base: SourceStatusBase, input: SourceStatusInput) {
	return input.search?.recordsWaiting ? searchStatus(base, input) : null;
}

/** A run adding PDFs: its records' search update shows first, since it came first. */
function pdfStageStatus(
	base: SourceStatusBase,
	run: NonNullable<SourceStatusInput["activeRun"]>,
	input: SourceStatusInput,
): SourceStatus {
	const missed = run.pdfsMissed ?? 0;
	return (
		recordsSearchStatus(base, input) ?? {
			...base,
			...runProgress(run, input.now),
			pdfs: { added: run.recordsDone - missed, missed },
			phase: "pdfs",
		}
	);
}

const isImporting = (status: SourceStatus) => status.state === "running" && status.phase === "import";

type SearchProgress = NonNullable<SourceStatusInput["search"]>;

/**
 * What a status is slowest to learn: the counts that read every record a source holds, or every search event of its
 * runs. On a community of half a million records they take seconds, and the admin and the worker's report both ask
 * every few seconds, so they are counted apart from the rest of a status and kept between reads (keepSourceCounts).
 */
type SourceCounts = {
	/** Search work of the runs that still have some waiting, by source. */
	search: Record<string, SearchProgress>;
	/** PDFs published on each source's records. */
	pdfsAdded: Record<string, number>;
	/** Records each source has in the public library. A source mid-import is left out. */
	searchable: Record<string, number>;
	/** Null for a reader that shows no screening. */
	screening: Record<string, ScreeningCounts> | null;
};

/** Counts are not counted again sooner than this. */
const COUNTS_MIN_AGE_MS = 2_000;
/** Nor until twice as long as the last count took has passed, so counting takes a third of one connection's time at most. */
const COUNTS_REST = 2;
/** How long a reader with pages to tell waits for a count that is due. A small community's count is done well within it. */
const COUNTS_QUICK_MS = 250;

/**
 * What a reader's counts are for. `sources` is what gets counted: counts of other sources can't answer. `standing` is
 * where those sources stand: when it moves, as when a run starts, finishes or fails, the counts are due at once.
 */
type CountsFor = { sources: string; standing: string };

/**
 * Keeps a process's counts between status reads, so reading a status often costs only its small queries. The counts
 * are counted again once they are two seconds old, or twice as old as they took to count, and at once when a source
 * starts, finishes or fails. One count runs at a time, and the latest reader to need another gets it next.
 *
 * With `onChange`, a reader is not held up by counts that are due. Where counting is quick, as on a small community,
 * it waits that moment and gets the new counts. Where it is slow it gets the last counts at once, the new ones are
 * counted behind it, and `onChange` is called when they differ, so whoever shows them reads again. Without `onChange`
 * a reader waits for counts that are due. Either reader waits when there are no counts for its sources yet.
 */
export function keepSourceCounts(options: { onChange?: () => void; reuseSearchable?: boolean } = {}) {
	type Read = (searchable?: SourceCounts["searchable"]) => Promise<SourceCounts>;
	let kept: (CountsFor & { counts: SourceCounts; at: number; took: number; searchableAt: number }) | null = null;
	let counting: (CountsFor & { run: Promise<void> }) | null = null;
	/** The latest reader that found a count for other sources, or another standing, under way: counted for next. */
	let wanted: { counted: CountsFor; read: Read } | null = null;
	const count = (counted: CountsFor, read: Read) => {
		const started = Date.now();
		// Busy workers still need fresh search, PDF and screening progress on each report.
		const reuse = options.reuseSearchable && kept?.sources === counted.sources && kept.standing === counted.standing
			&& started - kept.searchableAt < SEARCHABLE_MAX_AGE_MS ? kept : null;
		const run = read(reuse?.counts.searchable)
			.then((counts) => {
				const changed = kept !== null && JSON.stringify(kept.counts) !== JSON.stringify(counts);
				kept = { ...counted, counts, at: Date.now(), took: Date.now() - started, searchableAt: reuse?.searchableAt ?? started };
				if (changed) options.onChange?.();
			})
			.finally(() => {
				counting = null;
				const next = wanted;
				wanted = null;
				if (next && (next.counted.sources !== kept?.sources || next.counted.standing !== kept.standing)) count(next.counted, next.read);
			});
		// A count nobody waits for must not end the process when it fails: the last counts stay, and the next read counts again.
		run.catch((error: unknown) => {
			if (options.onChange) console.error("The sources' counts could not be counted again; the last ones stay", error);
		});
		counting = { ...counted, run };
		return counting;
	};
	const due = (held: NonNullable<typeof kept>, standing: string) =>
		held.standing !== standing || Date.now() - held.at >= Math.max(COUNTS_MIN_AGE_MS, held.took * COUNTS_REST);
	/** Whether a count under way ends within a moment. Counts that took longer last time will again, and aren't waited for at all. */
	const endsInAMoment = async (run: Promise<void>, lastTook: number) => {
		if (lastTook > COUNTS_QUICK_MS) return false;
		const moment = new Promise<false>((resolve) => setTimeout(() => resolve(false), COUNTS_QUICK_MS));
		return Promise.race([run.then(() => true, () => false), moment]);
	};
	/** The counts kept for these sources, wherever they stood when counted. */
	const keptFor = (sources: string) => (kept?.sources === sources ? kept : null);
	/** The count under way, or one started for this reader, and whether it is the count this reader asked for. */
	const underWay = (counted: CountsFor, read: Read) => {
		const under = counting ?? count(counted, read);
		const ours = under.sources === counted.sources && under.standing === counted.standing;
		if (!ours) wanted = { counted, read };
		// Another reader's count is waited out whatever comes of it: its failure is not this reader's, whose own comes next.
		return { run: under.run, ended: ours ? under.run : under.run.catch(() => undefined) };
	};
	return async (counted: CountsFor, read: Read): Promise<SourceCounts> => {
		for (;;) {
			const usable = keptFor(counted.sources);
			if (usable && !due(usable, counted.standing)) return usable.counts;
			const under = underWay(counted, read);
			if (!usable || !options.onChange) await under.ended;
			else if (!(await endsInAMoment(under.run, usable.took))) return usable.counts;
		}
	};
}

export type SourceCountsKeeper = ReturnType<typeof keepSourceCounts>;

/**
 * Every imported source's status. What changes by the second (a run's progress, a failure, an issue) is read on every
 * call, from small tables and indexes. The counts come from `counts` when the caller keeps them, and are counted now
 * when it doesn't.
 */
export async function readSourceStatuses(
	database: Database,
	options: {
		hiddenTags: readonly string[];
		now?: Date;
		counts?: SourceCountsKeeper;
		/** False for a reader that shows no screening, which then isn't read or counted. */
		screening?: boolean;
	},
): Promise<SourceStatus[]> {
	const now = options.now ?? new Date();
	const hiddenTags = options.hiddenTags.map((name) => name.toLowerCase());
	const screens = options.screening !== false;
	const [sources, states, failedRows, issueRows, missedPdfRows, failedStageByKey, screening] =
		await Promise.all([
			database
				.select({
					config: sourceConnection.config,
					key: sourceConnection.key,
					provider: sourceConnection.provider,
				})
				.from(sourceConnection)
				// A source dropped from the configuration stays as a removed row.
				.where(
					and(
						ne(sourceConnection.provider, NATIVE_SOURCE_CONNECTION_KEY),
						ne(sourceConnection.status, "removed"),
					),
				)
				.orderBy(asc(sourceConnection.key)),
			database
				.select({
					key: sourceSyncState.sourceConnectionKey,
					lastChangedRecords: sourceSyncState.lastChangedRecords,
					lastError: sourceSyncState.lastError,
					lastErrorCode: sourceSyncState.lastErrorCode,
					lastFailureAt: sourceSyncState.lastFailureAt,
					lastSuccessAt: sourceSyncState.lastSuccessAt,
					leaseExpiresAt: sourceSyncState.leaseExpiresAt,
					recordsDone: sourceSyncRun.recordsDone,
					recordsFrom: sourceSyncRun.recordsFrom,
					recordsFromAt: sourceSyncRun.recordsFromAt,
					recordsTotal: sourceSyncRun.recordsTotal,
					runStartedAt: sourceSyncRun.startedAt,
					runStage: sourceSyncRun.stage,
					runPdfsMissed: sourceSyncRun.pdfsMissed,
				})
				.from(sourceSyncState)
				.leftJoin(sourceSyncRun, eq(sourceSyncState.activeRunId, sourceSyncRun.id)),
			database
				.select({
					count: sql<number>`count(*)::int`,
					key: sourceSyncRun.sourceConnectionKey,
				})
				.from(outbox)
				.innerJoin(sourceSyncRun, eq(outbox.sourceSyncRunId, sourceSyncRun.id))
				.where(and(isNull(outbox.processedAt), isNotNull(outbox.deadLetteredAt)))
				.groupBy(sourceSyncRun.sourceConnectionKey),
			database
				.select({
					code: sourceRecordIssue.code,
					count: sql<number>`count(*)::int`,
					key: sourceRecordIssue.sourceConnectionKey,
				})
				.from(sourceRecordIssue)
				.where(isNull(sourceRecordIssue.dismissedAt))
				.groupBy(sourceRecordIssue.sourceConnectionKey, sourceRecordIssue.code),
			database
				.select({ count: sql<number>`count(*)::int`, key: sourceRecordIssue.sourceConnectionKey })
				.from(sourceRecordIssue)
				.where(and(isNull(sourceRecordIssue.dismissedAt), inArray(sourceRecordIssue.code, PDF_ISSUE_CODES)))
				.groupBy(sourceRecordIssue.sourceConnectionKey),
			readFailedStages(database),
			screens ? readScreeningProgress(database) : [],
		]);
	const stateByKey = new Map(states.map((row) => [row.key, row]));
	const failedByKey = new Map(failedRows.map((row) => [row.key, row.count]));
	const missedPdfsByKey = new Map(missedPdfRows.map((row) => [row.key, row.count]));
	const issuesByKey = new Map<string, Record<string, number>>();
	for (const row of issueRows) {
		issuesByKey.set(row.key, { ...issuesByKey.get(row.key), [row.code]: row.count });
	}

	// What is known of each source before anything is counted. PDFs it could not download are null for a source
	// that adds none.
	const known = sources.map(({ config, key, provider }) => {
		const state = stateByKey.get(key) ?? NEVER_RUN;
		return {
			activeRun: activeRunOf(state),
			issues: issuesByKey.get(key) ?? {},
			key,
			lastChange: state.lastChangedRecords ? { records: state.lastChangedRecords } : null,
			lastError: lastErrorOf(state, failedStageByKey.get(key) ?? null),
			lastSuccessAt: state.lastSuccessAt,
			missedPdfs: addsPdfs(provider, config) ? (missedPdfsByKey.get(key) ?? 0) : null,
			now,
			provider,
			searchFailed: failedByKey.get(key) ?? 0,
		};
	});
	const statusesWith = (counts: Pick<SourceCounts, "search" | "pdfsAdded"> | null) =>
		known.map(({ missedPdfs, ...source }) =>
			sourceStatus({
				...source,
				// A PDF counts for every source holding the record, not only the one that published it.
				pdfs: missedPdfs === null ? null : { added: counts?.pdfsAdded[source.key] ?? 0, missed: missedPdfs },
				search: counts?.search[source.key] ?? null,
				searchable: 0,
			}),
		);
	// Where each source stands before anything is counted: importing, failed, or neither.
	const standing = statusesWith(null);
	// Every record is read to count them, so a source mid-import is left out.
	const counted = standing.filter((status) => !isImporting(status)).map(({ key }) => key);
	const pdfSources = known.filter((source) => source.missedPdfs !== null).map(({ key }) => key);
	const count = async (searchable?: SourceCounts["searchable"]): Promise<SourceCounts> => ({
		// One after the other, so counting holds one database connection however many ask at once.
		search: await readSearchProgress(database),
		pdfsAdded: await countPublishedPdfs(database, pdfSources),
		searchable: searchable ?? await countSearchable(database, counted, hiddenTags),
		screening: screens ? await countScreeningGrades(database) : null,
	});
	const countsFor = {
		sources: JSON.stringify([hiddenTags, screens, counted, pdfSources]),
		// A run that ended since the last count, a failure, a new subject or a request to grade: each moves this.
		standing: JSON.stringify([
			standing.map((status) => [status.key, status.state, status.state === "running" ? status.phase : null]),
			known.map((source) => [source.lastSuccessAt, source.lastError?.at]),
			screening.map((source) => [source.key, source.subjectHash, source.gradingOf]),
		]),
	};
	const counts = await (options.counts ? options.counts(countsFor, count) : count());
	const screeningByKey = counts.screening ? screeningStatuses(screening, counts.screening) : null;
	return statusesWith(counts).map((status) => ({
		...status,
		searchable: isImporting(status) ? null : (counts.searchable[status.key] ?? 0),
		screening: screeningByKey?.get(status.key) ?? null,
	}));
}

/** Search work queued by each source's runs that still have some waiting: all the events of those runs. */
async function readSearchProgress(database: Database): Promise<Record<string, SearchProgress>> {
	const rows = await database
		.select({
			done: sql<number>`count(*) filter (where ${outbox.processedAt} is not null or ${outbox.deadLetteredAt} is not null)::int`,
			key: sourceSyncRun.sourceConnectionKey,
			startedAt: sql<Date>`min(${outbox.createdAt})`.mapWith(outbox.createdAt),
			total: sql<number>`count(*)::int`,
			// Each event's own run says whether it was queued before that run's PDF stage began.
			recordsWaiting: sql<number>`count(*) filter (where ${outbox.processedAt} is null and ${outbox.deadLetteredAt} is null and not coalesce(${sourceSyncRun.stage} = 'pdfs' and ${outbox.createdAt} >= ${sourceSyncRun.recordsFromAt}, false))::int`,
		})
		.from(outbox)
		.innerJoin(sourceSyncRun, eq(outbox.sourceSyncRunId, sourceSyncRun.id))
		.where(
			inArray(
				outbox.sourceSyncRunId,
				database
					.selectDistinct({ id: outbox.sourceSyncRunId })
					.from(outbox)
					.where(
						and(
							isNotNull(outbox.sourceSyncRunId),
							isNull(outbox.processedAt),
							isNull(outbox.deadLetteredAt),
						),
					),
			),
		)
		.groupBy(sourceSyncRun.sourceConnectionKey);
	return Object.fromEntries(rows.map(({ key, ...progress }) => [key, progress]));
}

/** Whether any source is importing or has search work waiting: cheap enough to ask every few seconds. */
export async function hasSourceActivity(database: Database, now = new Date()) {
	// A dead worker's lease on a source paused since is not work under way.
	const [running] = await database
		.select({ key: sourceSyncState.sourceConnectionKey })
		.from(sourceSyncState)
		.innerJoin(sourceConnection, eq(sourceConnection.key, sourceSyncState.sourceConnectionKey))
		.where(
			and(
				isNotNull(sourceSyncState.activeRunId),
				gt(sourceSyncState.leaseExpiresAt, now),
				eq(sourceConnection.status, "active"),
			),
		)
		.limit(1);
	if (running) return true;
	// Records due to be read within the minute: screening reports its progress as often as an import does, and a read
	// waiting out a long retry doesn't keep the reports frequent.
	const reading = await database.execute(sql`SELECT 1 FROM "itemReadingQueue" WHERE "nextAttemptAt" <= now() + interval '1 minute' LIMIT 1`);
	if (reading.rows.length) return true;
	const [waiting] = await database
		.select({ id: outbox.id })
		.from(outbox)
		.where(
			and(
				isNotNull(outbox.sourceSyncRunId),
				isNull(outbox.processedAt),
				isNull(outbox.deadLetteredAt),
			),
		)
		.limit(1);
	return waiting !== undefined;
}

/**
 * A record the public library shows, by the search projection's rule. Hidden tags come lowercased. "Not deleted" is
 * written on the column, which the planner has statistics for: as coalesce(deleted, 0) = 0 it expected one record in
 * two hundred to pass, and looked every record's links and readings up one at a time.
 */
function isPublicRecord(database: Database, hiddenTags: string[]) {
	return and(
		or(isNull(item.deleted), eq(item.deleted, 0)),
		isNull(item.parentItem),
		notInArray(sql`lower(${item.itemType}::text)`, [...PARENT_REQUIRED_ITEM_TYPES]),
		notExists(database.select({ itemKey: itemReading.itemKey }).from(itemReading).where(and(eq(itemReading.itemKey, item.key), eq(itemReading.screenedOut, true)))),
		hiddenTags.length > 0
			? notExists(
					database
						.select({ itemKey: itemToTag.itemKey })
						.from(itemToTag)
						.where(
							and(
								eq(itemToTag.itemKey, item.key),
								inArray(sql`lower(${itemToTag.tagName})`, hiddenTags),
							),
						),
				)
			: undefined,
	);
}

/**
 * Records each source has in the public library. Counted only for the sources
 * that show it: this reads every record.
 */
async function countSearchable(
	database: Database,
	sourceKeys: string[],
	hiddenTags: string[],
): Promise<Record<string, number>> {
	if (sourceKeys.length === 0) return {};
	const rows = await database
		.select({
			count: sql<number>`count(*)::int`,
			key: itemSourceLink.sourceConnectionKey,
		})
		.from(itemSourceLink)
		.innerJoin(item, eq(item.key, itemSourceLink.itemKey))
		.where(
			and(
				inArray(itemSourceLink.sourceConnectionKey, sourceKeys),
				// A record the source withdrew stays public through another source.
				eq(itemSourceLink.remoteDeleted, false),
				isPublicRecord(database, hiddenTags),
			),
		)
		.groupBy(itemSourceLink.sourceConnectionKey);
	return Object.fromEntries(rows.map((row) => [row.key, row.count]));
}

/** How long workers reuse the community and per-source public record counts. */
const SEARCHABLE_MAX_AGE_MS = 60_000;

/**
 * The community's public records, each once however many of its sources hold
 * it: the number its search shows. It reads every record, so a count is reused
 * for a minute; reports come every few seconds while a source imports.
 */
export function publicRecordCounter(
	database: Database,
	options: { hiddenTags: readonly string[]; now?: () => number },
) {
	const now = options.now ?? Date.now;
	const hiddenTags = options.hiddenTags.map((name) => name.toLowerCase());
	let last: { count: number; countedAt: number } | null = null;
	return async () => {
		if (!last || now() - last.countedAt >= SEARCHABLE_MAX_AGE_MS) {
			const countedAt = now();
			const [row] = await database
				.select({ count: sql<number>`count(*)::int` })
				.from(item)
				.where(isPublicRecord(database, hiddenTags));
			last = { count: row?.count ?? 0, countedAt };
		}
		return last.count;
	};
}


type SyncStateRow = {
	lastChangedRecords: number | null;
	lastError: string | null;
	lastErrorCode: SourceSyncErrorCode | null;
	lastFailureAt: Date | null;
	lastSuccessAt: Date | null;
	leaseExpiresAt: Date | null;
	recordsDone: number | null;
	recordsFrom: number | null;
	recordsFromAt: Date | null;
	recordsTotal: number | null;
	runStartedAt: Date | null;
	runStage: "pdfs" | null;
	runPdfsMissed: number | null;
};

// A source the worker has not claimed yet has no sync state row.
const NEVER_RUN: SyncStateRow = {
	lastChangedRecords: null,
	lastError: null,
	lastErrorCode: null,
	lastFailureAt: null,
	lastSuccessAt: null,
	leaseExpiresAt: null,
	recordsDone: null,
	recordsFrom: null,
	recordsFromAt: null,
	recordsTotal: null,
	runStartedAt: null,
	runStage: null,
	runPdfsMissed: null,
};

function activeRunOf(state: SyncStateRow): SourceStatusInput["activeRun"] {
	if (!state.runStartedAt || !state.leaseExpiresAt) return null;
	return {
		leaseExpiresAt: state.leaseExpiresAt,
		recordsDone: state.recordsDone ?? 0,
		recordsFrom: state.recordsFrom,
		recordsFromAt: state.recordsFromAt,
		recordsTotal: state.recordsTotal,
		stage: state.runStage,
		pdfsMissed: state.runPdfsMissed,
		startedAt: state.runStartedAt,
	};
}

function lastErrorOf(state: SyncStateRow, failedStage: "pdfs" | null): SourceStatusInput["lastError"] {
	if (!state.lastError || !state.lastFailureAt) return null;
	return {
		at: state.lastFailureAt,
		// Failures saved before codes existed.
		code: state.lastErrorCode ?? "internal",
		details: state.lastError,
		inPdfs: failedStage === "pdfs",
	};
}

/** Sources of OpenAlex works add PDFs to their records when the configuration asks. */
function addsPdfs(provider: SourceProvider, config: unknown) {
	return (
		isOpenAlexWorkProvider(provider) &&
		typeof config === "object" &&
		config !== null &&
		"downloadPdfs" in config &&
		config.downloadPdfs === true
	);
}

const PDF_ISSUE_CODES = ["openalex_pdf_download_failed", "openalex_pdf_invalid", "openalex_pdf_storage_failed"];

/** Count published files only for sources that report PDF totals. */
async function countPublishedPdfs(database: Database, sourceKeys: string[]): Promise<Record<string, number>> {
	if (sourceKeys.length === 0) return {};
	const rows = await database
		.select({ count: sql<number>`count(*)::int`, key: itemSourceLink.sourceConnectionKey })
		.from(itemSourceLink)
		.innerJoin(itemFilePublication, eq(itemFilePublication.itemKey, itemSourceLink.itemKey))
		.where(and(inArray(itemSourceLink.sourceConnectionKey, sourceKeys), eq(itemSourceLink.remoteDeleted, false)))
		.groupBy(itemSourceLink.sourceConnectionKey);
	return Object.fromEntries(rows.map((row) => [row.key, row.count]));
}

/** The stage each source's latest failed run stopped in. */
async function readFailedStages(database: Database): Promise<Map<string, "pdfs" | null>> {
	const rows = await database
		.selectDistinctOn([sourceSyncRun.sourceConnectionKey], {
			key: sourceSyncRun.sourceConnectionKey,
			stage: sourceSyncRun.stage,
		})
		.from(sourceSyncRun)
		.where(eq(sourceSyncRun.status, "failed"))
		.orderBy(sourceSyncRun.sourceConnectionKey, desc(sourceSyncRun.finishedAt));
	return new Map(rows.map((row) => [row.key, row.stage]));
}
