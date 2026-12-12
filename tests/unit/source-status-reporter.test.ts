import { describe, expect, it, vi } from "vitest";

import type { SourceStatus } from "@/lib/source-ingestion/source-status";
import {
	createSourceStatusReporter,
	runSourceStatusReporter,
} from "@/lib/source-ingestion/status-reporter";

const credential = `els_${"a".repeat(43)}`;

function status(overrides: Partial<SourceStatus> = {}): SourceStatus {
	return {
		changed: 14,
		issues: {},
		key: "zotero-2129771",
		lastSuccessAt: "2026-09-27T12:08:00.000Z",
		provider: "zotero",
		searchFailed: 0,
		searchable: 12_450,
		state: "succeeded",
		...overrides,
	} as SourceStatus;
}

function reporter(read: () => Promise<SourceStatus[]>, fetch: typeof globalThis.fetch, countRecords = async () => 12_450) {
	const log = vi.fn();
	const report = createSourceStatusReporter({
		convexSiteUrl: "https://convex-site.example.org",
		fetch,
		libraryId: "lib123",
		log,
		machineCredential: credential,
		now: () => new Date("2026-09-27T12:10:00.000Z"),
		read: async () => ({ sources: await read(), records: await countRecords() }),
	});
	return { log, report };
}

describe("source status reporter", () => {
	it("posts the snapshot to OpenScholar with the library's machine credential", async () => {
		const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 204 }));
		const { report } = reporter(async () => [status()], fetch);

		await report();

		const [url, init] = fetch.mock.calls[0]!;
		expect(String(url)).toBe("https://convex-site.example.org/api/v1/evidence-libraries/source-status");
		expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${credential}`);
		expect(JSON.parse(String(init?.body))).toEqual({
			libraryId: "lib123",
			observedAt: "2026-09-27T12:10:00.000Z",
			records: 12_450,
			sources: [status()],
			version: 1,
		});
	});

	it("sends nothing while the status has not changed", async () => {
		const fetch = vi.fn(async () => new Response(null, { status: 204 }));
		const { report } = reporter(async () => [status()], fetch);

		await report();
		await report();

		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("reports again when only the community's total changed", async () => {
		const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 204 }));
		let records = 12_450;
		const { report } = reporter(async () => [status()], fetch, async () => records);

		await report();
		records = 12_451;
		await report();

		expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).records)).toEqual([12_450, 12_451]);
	});

	it("retries an unchanged snapshot after a failed post, logging the failure once", async () => {
		const fetch = vi
			.fn(async () => new Response(null, { status: 204 }))
			.mockResolvedValueOnce(new Response("no route", { status: 404 }))
			.mockResolvedValueOnce(new Response("no route", { status: 404 }));
		const { log, report } = reporter(async () => [status()], fetch);

		await report();
		await report();
		await report();
		await report();

		expect(fetch).toHaveBeenCalledTimes(3);
		expect(log).toHaveBeenCalledTimes(1);
		expect(log.mock.calls[0]![0]).toContain("404");
	});

	it("times the snapshot before reading it, so a slow read never passes for a newer one", async () => {
		const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 204 }));
		let clock = Date.parse("2026-09-27T12:10:00.000Z");
		const report = createSourceStatusReporter({
			convexSiteUrl: "https://convex-site.example.org",
			fetch,
			libraryId: "lib123",
			machineCredential: credential,
			now: () => new Date(clock),
			read: async () => {
				clock += 30_000;
				return { sources: [status()], records: 12_450 };
			},
		});

		await report();

		expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).observedAt).toBe("2026-09-27T12:10:00.000Z");
	});

	it("tries a failed report again at the next check, then waits out the idle interval", async () => {
		const controller = new AbortController();
		const report = vi
			.fn<ReturnType<typeof createSourceStatusReporter>>()
			.mockResolvedValueOnce("retry")
			.mockResolvedValue("current");
		const wait = vi.fn(async () => {
			if (wait.mock.calls.length === 3) controller.abort();
		});

		await runSourceStatusReporter({
			isActive: async () => false,
			now: () => 0,
			onError: vi.fn(),
			report,
			signal: controller.signal,
			wait,
		});

		// First check fails, the second succeeds, the third is idle and not due.
		expect(report).toHaveBeenCalledTimes(2);
	});

	it("backs off repeated credential rejections, then reports fresh progress at the normal pace", async () => {
		const controller = new AbortController();
		const responses = [401, 401, 401, 401, 401, 401, 503, 401, 204];
		const totals: number[] = [];
		const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			totals.push(JSON.parse(String(init?.body)).records);
			return new Response(null, { status: responses.shift() ?? 204 });
		});
		let elapsed = 0;
		const waits: number[] = [];
		const { report } = reporter(async () => [], fetch, async () => elapsed);
		await runSourceStatusReporter({
			isActive: async () => true,
			now: () => elapsed,
			onError: vi.fn(),
			report,
			signal: controller.signal,
			wait: async (ms) => {
				waits.push(ms);
				elapsed += ms;
				if (waits.length === 10) controller.abort();
			},
		});

		expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 5_000, 5_000, 5_000, 5_000]);
		expect(totals.slice(-2)).toEqual([205_000, 210_000]);
	});

	it("reports once more when work stops, so the finished state shows at once", async () => {
		const controller = new AbortController();
		const activity = [true, false, false];
		const isActive = vi.fn(async () => activity.shift() ?? false);
		const report = vi.fn<ReturnType<typeof createSourceStatusReporter>>().mockResolvedValue("current");
		const wait = vi.fn(async () => {
			if (wait.mock.calls.length === 3) controller.abort();
		});

		await runSourceStatusReporter({
			isActive,
			now: () => 0,
			onError: vi.fn(),
			report,
			signal: controller.signal,
			wait,
		});

		// Active, then the check right after it stopped; the idle one after that waits.
		expect(report).toHaveBeenCalledTimes(2);
		// Only the report made while work is under way may answer from kept counts: the one after it stops counts afresh.
		expect(report.mock.calls).toEqual([[true], [false]]);
	});

	it("retries a failed report from an import that ended before the next check", async () => {
		const controller = new AbortController();
		const activity = [true, false, false];
		const isActive = vi.fn(async () => activity.shift() ?? false);
		const report = vi.fn<ReturnType<typeof createSourceStatusReporter>>().mockResolvedValueOnce("retry").mockResolvedValue("current");
		const wait = vi.fn(async () => {
			if (wait.mock.calls.length === 3) controller.abort();
		});

		await runSourceStatusReporter({ isActive, now: () => 0, onError: vi.fn(), report, signal: controller.signal, wait });

		// Failed while active, retried once work stopped, then idle.
		expect(report).toHaveBeenCalledTimes(2);
	});
});
