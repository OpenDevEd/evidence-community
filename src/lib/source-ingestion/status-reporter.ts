import { setTimeout as delay } from "node:timers/promises";

import type { SourceStatus } from "./source-status";

const SOURCE_STATUS_PATH = "/api/v1/evidence-libraries/source-status";
/** How often the worker checks for work, and the longest it goes without a report. */
export const ACTIVITY_CHECK_MS = 5_000;
const IDLE_REPORT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
// A raw error can be 32 KiB; OpenScholar only shows it folded away.
const MAX_FAILURE_DETAILS = 4_096;

/** OpenScholar has this snapshot, a transient failure needs a retry, or the credential was rejected (401). */
type ReportResult = "current" | "retry" | "unauthorized";

type ReporterOptions = {
	convexSiteUrl: string;
	libraryId: string;
	machineCredential: string;
	/**
	 * Reads every source's status. `busy` says a source is importing or its search update runs, so the next report
	 * comes in seconds and the reader may answer from counts it keeps. A report made when work has just ended, at the
	 * idle interval, or as the worker stops is not busy: it checks for changes or counts afresh.
	 */
	read: (busy: boolean) => Promise<{ sources: SourceStatus[]; records: number }>;
	fetch?: typeof fetch;
	now?: () => Date;
	log?: (message: string) => void;
};

function trimFailure(status: SourceStatus): SourceStatus {
	if (status.state !== "failed") return status;
	return {
		...status,
		failure: { ...status.failure, details: status.failure.details.slice(0, MAX_FAILURE_DETAILS) },
	};
}

/**
 * Sends the library's source status to OpenScholar when it changed. A failed
 * post is not remembered as sent, so the next call tries again.
 */
export function createSourceStatusReporter(options: ReporterOptions) {
	const request = options.fetch ?? fetch;
	const now = options.now ?? (() => new Date());
	const log = options.log ?? console.error;
	const url = new URL(SOURCE_STATUS_PATH, options.convexSiteUrl);
	let sent: string | null = null;
	let lastProblem: string | null = null;

	function failed(problem: string) {
		// One line per distinct failure, not one every few seconds.
		if (problem !== lastProblem) log(`Source status report to ${url.href} failed: ${problem}`);
		lastProblem = problem;
	}

	return async function report(busy = false): Promise<ReportResult> {
		// Timed before the read, so a slow read cannot pass for a newer one.
		const observedAt = now().toISOString();
		const { sources: statuses, records } = await options.read(busy);
		const sources = statuses.map(trimFailure);
		const snapshot = JSON.stringify({ records, sources });
		if (snapshot === sent) {
			lastProblem = null;
			return "current";
		}
		try {
			const response = await request(url, {
				body: JSON.stringify({
					libraryId: options.libraryId,
					observedAt,
					records,
					sources,
					version: 1,
				}),
				headers: {
					Authorization: `Bearer ${options.machineCredential}`,
					"Content-Type": "application/json",
				},
				method: "POST",
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			if (!response.ok) {
				const body = (await response.text().catch(() => "")).slice(0, 500);
				failed(`Openscholar answered ${response.status}${body ? `: ${body}` : ""}`);
				return response.status === 401 ? "unauthorized" : "retry";
			}
			sent = snapshot;
			lastProblem = null;
			return "current";
		} catch (error) {
			failed(error instanceof Error ? error.message : String(error));
			return "retry";
		}
	};
}

/**
 * Reports until the signal aborts: every few seconds while a source imports
 * or its search update runs, and at least once a minute otherwise.
 */
export async function runSourceStatusReporter(options: {
	report: (busy: boolean) => Promise<ReportResult>;
	/** A cheap check for work under way, run every few seconds. */
	isActive: () => Promise<boolean>;
	onError: (error: unknown) => void;
	signal: AbortSignal;
	now?: () => number;
	wait?: (milliseconds: number, signal: AbortSignal) => Promise<unknown>;
}) {
	const now = options.now ?? Date.now;
	const wait = options.wait ?? ((milliseconds, signal) => delay(milliseconds, undefined, { signal }));
	let lastReport = Number.NEGATIVE_INFINITY;
	// Owed from the moment work is seen until a report after it goes through,
	// so the end of the work shows at once even when a post failed on the way.
	let owed = false;
	async function check() {
		const active = await options.isActive();
		if (active) owed = true;
		const checkedAt = now();
		if (!owed && checkedAt - lastReport < IDLE_REPORT_MS) return;
		const result = await options.report(active);
		if (result === "current") {
			lastReport = checkedAt;
			owed = active;
		}
		return result;
	}

	let retryAfterRejection = ACTIVITY_CHECK_MS;
	while (!options.signal.aborted) {
		const result = await check().catch(options.onError);
		// The credential is fixed until restart. After a second rejection,
		// avoid rereading and posting a whole snapshot every five seconds.
		const rejected = result === "unauthorized";
		const pause = rejected ? retryAfterRejection : ACTIVITY_CHECK_MS;
		retryAfterRejection = rejected ? Math.min(2 * pause, IDLE_REPORT_MS) : ACTIVITY_CHECK_MS;
		await wait(pause, options.signal).catch(() => undefined);
	}
}
