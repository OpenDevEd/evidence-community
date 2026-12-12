import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SourceCredentialNotFoundError } from "@/lib/source-ingestion/credentials";
import { OpenAlexApiError } from "@/lib/source-ingestion/openalex/client";
import {
	classifySourceError,
	keepSourceCounts,
	sourceStatus,
	type SourceStatusInput,
} from "@/lib/source-ingestion/source-status";
import { ZoteroApiError } from "@/lib/source-ingestion/zotero/client";
import { screeningStatuses, type ScreeningCounts, type ScreeningProgress } from "@/lib/readings/screening";
import { ZoteroSnapshotChangedError, ZoteroSnapshotTooLargeError } from "@/lib/source-ingestion/zotero/connection";

const now = new Date("2026-09-27T12:10:00.000Z");
const minutesAgo = (minutes: number) =>
	new Date(now.getTime() - minutes * 60_000);

function input(overrides: Partial<SourceStatusInput> = {}): SourceStatusInput {
	return {
		activeRun: null,
		issues: {},
		key: "zotero-2129771",
		lastChange: null,
		lastError: null,
		lastSuccessAt: null,
		now,
		provider: "zotero",
		search: null,
		searchFailed: 0,
		pdfs: null,
		searchable: 0,
		...overrides,
	};
}

describe("sourceStatus", () => {
	it("shows a run that reported records as importing, with time left from its rate so far", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					recordsDone: 3_000,
					recordsFrom: 0,
					recordsFromAt: minutesAgo(2),
					recordsTotal: 12_000,
					startedAt: minutesAgo(2),
				},
			}),
		);
		expect(status).toMatchObject({
			done: 3_000,
			minutesLeft: 6,
			phase: "import",
			startedAt: minutesAgo(2).toISOString(),
			state: "running",
			total: 12_000,
		});
	});

	it("measures a resumed import's rate from where this run picked up", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					recordsDone: 9_100,
					recordsFrom: 9_000,
					recordsFromAt: minutesAgo(1),
					recordsTotal: 10_000,
					startedAt: minutesAgo(2),
				},
			}),
		);
		expect(status).toMatchObject({ done: 9_100, minutesLeft: 9, state: "running" });
	});

	it("does not call a run importing before it reports anything, so no-change runs do not flash", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					recordsDone: 0,
					recordsFrom: null,
					recordsFromAt: null,
					recordsTotal: null,
					startedAt: minutesAgo(0),
				},
				lastSuccessAt: minutesAgo(1),
				searchable: 40,
			}),
		);
		expect(status.state).toBe("succeeded");
	});

	it("shows an import picked up after a restart as importing, not as the interrupted run's failure", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					recordsDone: 0,
					recordsFrom: null,
					recordsFromAt: null,
					recordsTotal: null,
					startedAt: minutesAgo(0),
				},
				lastError: {
					at: minutesAgo(0),
					code: "interrupted",
					details: "SourceLeaseLostError: worker lease expired",
				},
			}),
		);
		expect(status).toMatchObject({ phase: "import", state: "running" });
	});

	it("keeps the total unknown when the source has not said it", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					recordsDone: 200,
					recordsFrom: 0,
					recordsFromAt: minutesAgo(1),
					recordsTotal: null,
					startedAt: minutesAgo(1),
				},
			}),
		);
		expect(status).toMatchObject({ minutesLeft: null, state: "running", total: null });
	});

	it("shows search progress after the import finished, even when a newer run already succeeded", () => {
		const status = sourceStatus(
			input({
				lastSuccessAt: minutesAgo(0),
				search: { done: 900, startedAt: minutesAgo(3), total: 1_200, recordsWaiting: 300 },
			}),
		);
		expect(status).toMatchObject({
			done: 900,
			minutesLeft: 1,
			phase: "search",
			state: "running",
			total: 1_200,
		});
	});

	it("puts a failed import ahead of search work still waiting", () => {
		const status = sourceStatus(
			input({
				lastError: { at: minutesAgo(1), code: "access_denied", details: "ZoteroApiError: 403" },
				search: { done: 1, startedAt: minutesAgo(3), total: 5, recordsWaiting: 4 },
			}),
		);
		expect(status).toMatchObject({
			failure: { at: minutesAgo(1).toISOString(), code: "access_denied" },
			state: "failed",
		});
	});

	it("reports a run whose worker lease ran out as interrupted", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(1),
					recordsDone: 50,
					recordsFrom: 0,
					recordsFromAt: minutesAgo(9),
					recordsTotal: 100,
					startedAt: minutesAgo(9),
				},
			}),
		);
		expect(status).toMatchObject({
			failure: { at: minutesAgo(1).toISOString(), code: "interrupted" },
			state: "failed",
		});
	});

	it("treats finished search work as up to date, keeping failed search updates countable", () => {
		const status = sourceStatus(
			input({
				issues: { pdf_unavailable: 3 },
				lastChange: { records: 14 },
				lastSuccessAt: minutesAgo(2),
				search: { done: 20, startedAt: minutesAgo(3), total: 20, recordsWaiting: 0 },
				searchFailed: 2,
				searchable: 12_450,
			}),
		);
		expect(status).toMatchObject({
			changed: 14,
			issues: { pdf_unavailable: 3 },
			lastSuccessAt: minutesAgo(2).toISOString(),
			searchFailed: 2,
			searchable: 12_450,
			state: "succeeded",
		});
	});

	it("leaves the change count unknown until a run changes something", () => {
		expect(sourceStatus(input({ lastSuccessAt: minutesAgo(1) })).changed).toBeNull();
	});

	it("shows a run adding PDFs as the PDF step, counting this run's PDFs at its own rate", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					pdfsMissed: 100,
					recordsDone: 600,
					recordsFrom: 0,
					recordsFromAt: minutesAgo(2),
					recordsTotal: 2_000,
					stage: "pdfs",
					startedAt: minutesAgo(30),
				},
				pdfs: { added: 9_000, missed: 1_000 },
			}),
		);
		expect(status).toMatchObject({
			done: 600,
			minutesLeft: 5,
			pdfs: { added: 500, missed: 100 },
			phase: "pdfs",
			state: "running",
			total: 2_000,
		});
	});

	it("shows the records' search update before their PDFs", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					pdfsMissed: 0,
					recordsDone: 50,
					recordsFrom: 0,
					recordsFromAt: minutesAgo(1),
					recordsTotal: 2_000,
					stage: "pdfs",
					startedAt: minutesAgo(30),
				},
				search: { done: 400, startedAt: minutesAgo(10), total: 1_000, recordsWaiting: 600 },
			}),
		);
		expect(status).toMatchObject({ done: 400, phase: "search", state: "running", total: 1_000 });
	});

	it("keeps showing PDF progress while works found during the PDF stage are made searchable", () => {
		const status = sourceStatus(
			input({
				activeRun: {
					leaseExpiresAt: minutesAgo(-5),
					pdfsMissed: 7,
					recordsDone: 15_000,
					recordsFrom: 0,
					recordsFromAt: minutesAgo(40),
					recordsTotal: 50_000,
					stage: "pdfs",
					startedAt: minutesAgo(40),
				},
				// The records' search update finished; one work found during the PDF stage waits.
				search: { done: 90_002, startedAt: minutesAgo(60), total: 90_003, recordsWaiting: 0 },
			}),
		);
		expect(status).toMatchObject({ done: 15_000, phase: "pdfs", state: "running", total: 50_000 });
	});

	it("keeps the PDF stage of a run whose worker lease ran out, after the records' waiting search update", () => {
		const activeRun = {
			leaseExpiresAt: minutesAgo(1),
			recordsDone: 50,
			recordsFrom: 0,
			recordsFromAt: minutesAgo(5),
			recordsTotal: 100,
			stage: "pdfs" as const,
			startedAt: minutesAgo(30),
		};
		expect(sourceStatus(input({ activeRun }))).toMatchObject({ failedIn: "pdfs", state: "failed" });
		expect(
			sourceStatus(input({ activeRun, search: { done: 400, startedAt: minutesAgo(10), total: 1_000, recordsWaiting: 600 } })),
		).toMatchObject({ phase: "search", state: "running" });
	});

	it("shows the records' waiting search update before a stop while adding PDFs", () => {
		const status = sourceStatus(
			input({
				lastError: { at: minutesAgo(3), code: "internal", details: "Error: storage unavailable", inPdfs: true },
				search: { done: 400, startedAt: minutesAgo(10), total: 1_000, recordsWaiting: 600 },
			}),
		);
		expect(status).toMatchObject({ phase: "search", state: "running" });
	});

	it("says when a failed run had imported every record and stopped adding PDFs", () => {
		const failure = { at: minutesAgo(3), code: "internal" as const, details: "Error: storage unavailable" };
		expect(sourceStatus(input({ lastError: { ...failure, inPdfs: true } }))).toMatchObject({
			failedIn: "pdfs",
			state: "failed",
		});
		expect(sourceStatus(input({ lastError: failure }))).not.toHaveProperty("failedIn");
	});

	it("is idle before the first import", () => {
		expect(sourceStatus(input()).state).toBe("idle");
	});
});

describe("classifySourceError", () => {
	it.each([
		[new ZoteroApiError("Zotero request failed with 403 Forbidden", 403), "access_denied"],
		[new OpenAlexApiError("OpenAlex works returned 401", 401), "access_denied"],
		[new ZoteroApiError("Zotero request failed with 404 Not Found", 404), "not_found"],
		[new ZoteroApiError("Zotero request failed with 429", 429), "rate_limited"],
		[new OpenAlexApiError("OpenAlex works returned 400", 400), "invalid_query"],
		[new OpenAlexApiError("OpenAlex works request exhausted retries"), "unavailable"],
		[new ZoteroApiError("Zotero request failed with 503", 503), "unavailable"],
		[new SourceCredentialNotFoundError("openalex-teachers"), "missing_key"],
		[new ZoteroSnapshotTooLargeError("snapshot", 250_000, 200_000), "too_large"],
		[new ZoteroSnapshotChangedError(), "interrupted"],
		[new Error("database connection reset"), "internal"],
	] as const)("classifies %s as %s", (error, code) => {
		expect(classifySourceError(error)).toBe(code);
	});
});

describe("keepSourceCounts", () => {
	const counts = (searchable: number) => ({ search: {}, pdfsAdded: {}, searchable: { "oa-main": searchable }, screening: null });
	/** Counts for the same sources, standing as named. */
	const standing = (name: string) => ({ sources: "oa-main", standing: name });
	const idle = standing("idle");
	/** A count that takes `took` on the clock, and says how often it ran. */
	const counter = (took: number) => {
		let runs = 0;
		const read = async () => {
			runs += 1;
			vi.setSystemTime(Date.now() + took);
			return counts(runs);
		};
		return { read, runs: () => runs };
	};
	const later = (milliseconds: number) => vi.setSystemTime(Date.now() + milliseconds);
	/** A count that ends when the test says. */
	const held = () => {
		let finish = (_: ReturnType<typeof counts>) => {};
		let fail = (_: Error) => {};
		const read = vi.fn(() => new Promise<ReturnType<typeof counts>>((resolve, reject) => ((finish = resolve), (fail = reject))));
		return { read, finish: (value: ReturnType<typeof counts>) => finish(value), fail: (error: Error) => fail(error) };
	};
	const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

	beforeEach(() => {
		vi.useFakeTimers({ now: new Date("2026-12-04T12:00:00.000Z"), toFake: ["Date"] });
		vi.spyOn(console, "error").mockImplementation(() => undefined);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("keeps a count for twice as long as it took, so frequent reads don't count again", async () => {
		const keep = keepSourceCounts();
		const { read, runs } = counter(3_000);
		expect((await keep(idle, read)).searchable).toEqual({ "oa-main": 1 });
		later(5_000);
		expect((await keep(idle, read)).searchable).toEqual({ "oa-main": 1 });
		expect(runs()).toBe(1);
		later(1_000);
		expect((await keep(idle, read)).searchable).toEqual({ "oa-main": 2 });
		expect(runs()).toBe(2);
	});

	it("reuses only the searchable total across busy reports for a minute or until a run ends", async () => {
		const keep = keepSourceCounts({ reuseSearchable: true });
		const busy = standing("downloading");
		let reports = 0;
		const read = async (searchable?: Record<string, number>) => {
			const fresh = counts(++reports);
			return { ...fresh, searchable: searchable ?? fresh.searchable, pdfsAdded: { "oa-main": reports } };
		};
		await keep(busy, read);
		later(55_000);
		expect(await keep(busy, read)).toMatchObject({ searchable: { "oa-main": 1 }, pdfsAdded: { "oa-main": 2 } });
		later(5_000);
		expect((await keep(busy, read)).searchable).toEqual({ "oa-main": 3 });
		expect((await keep(idle, read)).searchable).toEqual({ "oa-main": 4 });
	});

	it("counts again at once for a reader that waits when a source starts, finishes or fails", async () => {
		const keep = keepSourceCounts();
		const { read } = counter(3_000);
		await keep(standing("in its PDF stage"), read);
		expect((await keep(standing("finished"), read)).searchable).toEqual({ "oa-main": 2 });
	});

	it("gives a page the last counts when a source finishes, counts again behind it and tells the pages", async () => {
		const told = vi.fn();
		const keep = keepSourceCounts({ onChange: told });
		const { read, runs } = counter(3_000);
		await keep(standing("in its PDF stage"), read);
		expect((await keep(standing("finished"), read)).searchable).toEqual({ "oa-main": 1 });
		await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1));
		expect(runs()).toBe(2);
		expect((await keep(standing("finished"), read)).searchable).toEqual({ "oa-main": 2 });
	});

	it("makes a page wait too when the counts it has are of other sources", async () => {
		const keep = keepSourceCounts({ onChange: vi.fn() });
		const { read } = counter(3_000);
		await keep({ sources: "added-papers", standing: "importing" }, read);
		expect((await keep({ sources: "added-papers,oa-main", standing: "finished" }, read)).searchable).toEqual({ "oa-main": 2 });
	});

	it("gives a page the last counts when counting again is slow, and tells the pages when the new ones differ", async () => {
		const told = vi.fn();
		const keep = keepSourceCounts({ onChange: told });
		await keep(idle, async () => counts(1));
		later(2_000);
		const slow = held();
		expect((await keep(idle, slow.read)).searchable).toEqual({ "oa-main": 1 });
		expect(told).not.toHaveBeenCalled();
		slow.finish(counts(7));
		await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1));
		expect((await keep(idle, slow.read)).searchable).toEqual({ "oa-main": 7 });
	});

	it("doesn't hold a page at all for counts that took seconds last time", async () => {
		const told = vi.fn();
		const keep = keepSourceCounts({ onChange: told });
		const { read } = counter(3_000);
		await keep(idle, read);
		later(6_000);
		// The count behind this read is done before the read returns, and the read still answers with the last counts.
		expect((await keep(idle, read)).searchable).toEqual({ "oa-main": 1 });
		await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1));
	});

	it("gives a page the new counts themselves when counting again is quick", async () => {
		const keep = keepSourceCounts({ onChange: vi.fn() });
		await keep(idle, async () => counts(1));
		later(2_000);
		expect((await keep(idle, async () => counts(2))).searchable).toEqual({ "oa-main": 2 });
	});

	it("tells nobody when a new count finds the same numbers", async () => {
		const told = vi.fn();
		const keep = keepSourceCounts({ onChange: told });
		const same = vi.fn(async () => counts(1));
		await keep(idle, same);
		later(2_000);
		await keep(idle, same);
		await vi.waitFor(() => expect(same).toHaveBeenCalledTimes(2));
		await settled();
		expect(told).not.toHaveBeenCalled();
	});

	it("runs one count for readers that arrive together", async () => {
		const keep = keepSourceCounts();
		const { read, runs } = counter(0);
		await Promise.all([keep(idle, read), keep(idle, read), keep(idle, read)]);
		expect(runs()).toBe(1);
	});

	it("counts next for the latest reader that found the sources standing elsewhere while a count ran", async () => {
		const told = vi.fn();
		const keep = keepSourceCounts({ onChange: told });
		const { read } = counter(3_000);
		await keep(standing("in its PDF stage"), read);
		later(6_000);
		const slow = held();
		// A count for the PDF stage is under way when the run finishes: the page gets the last counts, and isn't forgotten.
		await keep(standing("in its PDF stage"), slow.read);
		const after = vi.fn(async () => counts(9));
		expect((await keep(standing("finished"), after)).searchable).toEqual({ "oa-main": 1 });
		expect(after).not.toHaveBeenCalled();
		slow.finish(counts(5));
		await vi.waitFor(() => expect(after).toHaveBeenCalledTimes(1));
		await settled();
		expect((await keep(standing("finished"), after)).searchable).toEqual({ "oa-main": 9 });
	});

	it("keeps the last counts when counting again fails, and counts again on the next read", async () => {
		const keep = keepSourceCounts({ onChange: vi.fn() });
		await keep(idle, async () => counts(1));
		later(2_000);
		expect((await keep(idle, async () => Promise.reject(new Error("timeout exceeded when trying to connect")))).searchable).toEqual({ "oa-main": 1 });
		await settled();
		expect((await keep(idle, async () => counts(3))).searchable).toEqual({ "oa-main": 3 });
	});

	it("fails only the reader whose count failed: one waiting behind it for other sources is counted for next", async () => {
		const keep = keepSourceCounts();
		const first = held();
		const failed = keep({ sources: "added-papers", standing: "idle" }, first.read);
		const waiting = keep(idle, async () => counts(4));
		first.fail(new Error("canceling statement due to statement timeout"));
		await expect(failed).rejects.toThrow("statement timeout");
		expect((await waiting).searchable).toEqual({ "oa-main": 4 });
	});
});

describe("screeningStatuses", () => {
	const progress = (overrides: Partial<ScreeningProgress> = {}): ScreeningProgress => ({
		key: "oa-main",
		subjectHash: "new-subject",
		gradingOf: 100,
		left: 100,
		latest: "Irrigation in the Sahel",
		aboutExample: "Irrigation in the Sahel",
		touchesExample: null,
		passingExample: null,
		notAboutExample: null,
		...overrides,
	});
	const counted = (overrides: Partial<ScreeningCounts> = {}): ScreeningCounts => ({
		subject: "Water",
		subjectHash: "old-subject",
		gradingOf: null,
		records: 100,
		grades: { about: 100, touches: 0, passing: 0, notAbout: 0 },
		ungraded: 0,
		...overrides,
	});

	it("never works out grading progress from a new subject's request and the last subject's count", () => {
		// The owner has just asked for 100 records to be graded against a new subject, and the counts are still the old one's.
		const status = screeningStatuses([progress()], { "oa-main": counted() }).get("oa-main");
		expect(status?.grading).toBeNull();
		expect(status?.subject).toBe("Water");
		// The reading under way is read now, and shows.
		expect(status?.reading).toEqual({ title: "Irrigation in the Sahel", left: 100 });
	});

	it("reports progress from the count made for the request", () => {
		const status = screeningStatuses([progress()], { "oa-main": counted({ subject: "Soil", subjectHash: "new-subject", gradingOf: 100, ungraded: 60 }) }).get("oa-main");
		expect(status?.grading).toEqual({ done: 40, of: 100 });
	});

	it("leaves out a source that began screening after the counts were made", () => {
		expect(screeningStatuses([progress({ key: "oa-new" })], { "oa-main": counted() }).has("oa-new")).toBe(false);
	});
});
