import { expect, it, vi } from "vitest";
import { fetch as transport, Response as TransportResponse } from "undici";
vi.mock("server-only", () => ({}));
// A report's PDF is downloaded from Openscholar through the public fetch.
vi.mock("undici", async (importOriginal) => ({ ...(await importOriginal<typeof import("undici")>()), fetch: vi.fn() }));

import { and, eq, isNull } from "drizzle-orm";
import { itemSourceLink, outbox, sourceConnection, sourceRecordIssue } from "@opendeved/evidence-library-core";
import { item } from "@/db/schema/tables/item";
import { itemFieldOverride } from "@/db/schema/topics";
import { syncOpenAlexSource } from "@/lib/source-ingestion/openalex/sync";
import { REPORTS_PATH } from "@/lib/openscholar-service";
import { COLLECTION_ITEMS_PATH } from "@/lib/source-ingestion/openscholar/client";
import { syncOpenScholarCollection } from "@/lib/source-ingestion/openscholar/sync";
import { classifySourceError } from "@/lib/source-ingestion/source-status";
import type { Database } from "@/db/database-schema";
import type { SourceItemUpsert } from "@/lib/source-ingestion/batch-schema";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";
import { MemoryFileStorage, createPdf } from "../helpers/file-storage";
import { createOpenAlexAttachmentProcessor } from "@/lib/source-ingestion/openalex/attachment-processor";

const service = {
	convexSiteUrl: "https://openscholar.test",
	libraryId: "library-1",
	libraryUrl: "https://openscholar.test/evidence-libraries/library-1",
	accountUrl: "https://accounts.openscholar.test/user",
	machineCredential: "m".repeat(47),
	oauth: { issuer: "https://clerk.openscholar.test", clientId: "client", clientSecret: "client-secret-value" },
} as Parameters<typeof syncOpenScholarCollection>[1]["service"];

const work = (id: number) => ({
	id: `https://openalex.org/W${id}`,
	type: "article",
	title: `Work ${id}`,
	updated_date: "2026-09-24T10:00:00Z",
});

/** OpenScholar answers with the collection it holds now; OpenAlex answers id filters. */
function services(collection: { current: { version: string; ids: number[] } | "owner_left" }) {
	const openAlexRequests: string[][] = [];
	const collectionRequests: { knownVersion: string | null }[] = [];
	const request = (async (input: string | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		if (url.pathname === COLLECTION_ITEMS_PATH) {
			const body = JSON.parse(String(init?.body)) as { knownVersion: string | null };
			collectionRequests.push({ knownVersion: body.knownVersion });
			const current = collection.current;
			if (current === "owner_left") return Response.json({ error: "owner_left" }, { status: 403 });
			const base = { contractVersion: 1, version: current.version, name: "Reading list" };
			if (body.knownVersion === current.version) return Response.json({ ...base, unchanged: true });
			return Response.json({
				...base,
				items: current.ids.map((id) => ({ itemId: `item-${id}`, openalexId: `W${id}`, doi: null })),
				nextCursor: null,
			});
		}
		const requested = url.searchParams.get("filter")!.match(/^ids\.openalex:([^,]+)/u)![1]!.split("|");
		openAlexRequests.push(requested);
		// Like OpenAlex, a request without a cursor gets no `next_cursor`.
		const meta = { count: requested.length, ...(url.searchParams.has("cursor") ? { next_cursor: null } : {}) };
		return Response.json({ meta, results: requested.map((id) => work(Number(id.slice(1)))) });
	}) as typeof fetch;
	return { request, openAlexRequests, collectionRequests };
}

async function connection(db: Database, key: string) {
	const [row] = await db.select().from(sourceConnection).where(eq(sourceConnection.key, key));
	return row!;
}

const context = async (db: Database, key: string) => ({
	database: db,
	sourceConnection: await connection(db, key),
	credentialResolver: async () => "test-key",
	heartbeat: async () => {},
});

/** Openscholar's answer about which DOIs are its reports, or null for a request that asks something else. */
function reportsAnswer(url: URL, init: RequestInit | undefined, reports: ReadonlyMap<string, object> = new Map()) {
	if (url.pathname !== REPORTS_PATH) return null;
	const { dois } = JSON.parse(String(init?.body)) as { dois: string[] };
	return Response.json({ reports: dois.map((doi) => reports.get(doi) ?? null) });
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

async function activeKeys(db: Database, sourceConnectionKey: string) {
	const rows = await db
		.select({ record: itemSourceLink.sourceRecordKey, itemKey: itemSourceLink.itemKey })
		.from(itemSourceLink)
		.where(and(eq(itemSourceLink.sourceConnectionKey, sourceConnectionKey), eq(itemSourceLink.remoteDeleted, false)));
	return new Map(rows.map((row) => [row.record, row.itemKey]));
}

async function seed(db: Database) {
	await db.insert(sourceConnection).values([
		{
			key: "oa-search",
			provider: "openalex",
			scopeKind: "query",
			config: {
				name: "AI in education",
				searchUrl: "/results/saved-search-1",
				approvedQuery: { version: "v1", approvedAt: "2026-09-24T10:00:00Z", query: { search: "AI" } },
				downloadPdfs: false,
			},
		},
		{
			key: "openscholar-c1",
			provider: "openscholar",
			scopeKind: "collection",
			externalScopeKey: "c1",
			config: { name: "Reading list", apiKeyMode: "platform", downloadPdfs: false },
		},
	]);
	await syncOpenAlexSource(await context(db, "oa-search"), {
		fetch: async () => Response.json({ meta: { count: 3, next_cursor: null }, results: [work(1), work(2), work(3)] }),
	});
}

it("imports a collection a hundred ids per request, shares works with an OpenAlex search, and follows its changes", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await seed(db);
		const collection = { current: { version: "v1", ids: range(2, 251) } as { version: string; ids: number[] } | "owner_left" };
		const { request, openAlexRequests, collectionRequests } = services(collection);

		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		// The first page shows the size, then the parts are read at once; the first part is read again.
		expect(openAlexRequests.length).toBeLessThanOrEqual(Math.ceil(250 / 100) + 1);
		expect(openAlexRequests.every((ids) => ids.length <= 100)).toBe(true);
		const search = await activeKeys(db, "oa-search");
		const followed = await activeKeys(db, "openscholar-c1");
		expect(followed.size).toBe(250);
		// A work in both sources is one record.
		expect(followed.get("W2")).toBe(search.get("W2"));
		expect(followed.get("W3")).toBe(search.get("W3"));
		expect(await db.select({ key: item.key }).from(item).where(isNull(item.parentItem))).toHaveLength(251);
		expect((await connection(db, "openscholar-c1")).displayName).toBe("Reading list");

		// An unchanged collection costs OpenScholar one request and OpenAlex none.
		openAlexRequests.length = 0;
		collectionRequests.length = 0;
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		expect(collectionRequests).toEqual([{ knownVersion: "v1" }]);
		expect(openAlexRequests).toEqual([]);

		// Items taken out leave the source; a work another source still holds stays public.
		collection.current = { version: "v2", ids: range(2, 250).filter((id) => id !== 3) };
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		const after = await activeKeys(db, "openscholar-c1");
		expect(after.has("W3")).toBe(false);
		expect(after.has("W251")).toBe(false);
		const [kept] = await db.select({ deleted: item.deleted }).from(item).where(eq(item.key, search.get("W3")!));
		const [withdrawn] = await db.select({ deleted: item.deleted }).from(item).where(eq(item.key, followed.get("W251")!));
		expect(kept?.deleted).toBe(0);
		expect(withdrawn?.deleted).toBe(1);

		// An emptied collection withdraws everything it held, without asking OpenAlex.
		openAlexRequests.length = 0;
		collection.current = { version: "v3", ids: [] };
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		expect(openAlexRequests).toEqual([]);
		expect((await activeKeys(db, "openscholar-c1")).size).toBe(0);
	});
}, 120_000);

it("adds a collection's PDFs through the shared PDF stage once its records are in", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await db.insert(sourceConnection).values({
			key: "openscholar-c1",
			provider: "openscholar",
			scopeKind: "collection",
			externalScopeKey: "c1",
			config: { name: "Reading list", apiKeyMode: "platform", downloadPdfs: true },
		});
		const ids = range(1, 150);
		const collection = { current: { version: "v1", ids } as { version: string; ids: number[] } | "owner_left" };
		const { request, openAlexRequests } = services(collection);
		const withPdfs = (async (input: string | URL, init?: RequestInit) => {
			const response = await request(input, init);
			if (new URL(String(input)).pathname === COLLECTION_ITEMS_PATH) return response;
			const page = (await response.json()) as { meta: unknown; results: ReturnType<typeof work>[] };
			return Response.json({
				...page,
				results: page.results.map((result) => ({
					...result,
					best_oa_location: { is_oa: true, pdf_url: `https://example.org/${result.id.split("/").pop()}.pdf` },
				})),
			});
		}) as typeof fetch;
		const downloaded: string[] = [];
		const processor = Object.assign(
			async (record: SourceItemUpsert) => {
				downloaded.push(record.sourceRecordKey);
				return record;
			},
			{ reuse: async (record: SourceItemUpsert) => record, flushCleanup: async () => {} },
		);

		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: withPdfs, attachmentProcessor: processor });

		expect(downloaded.sort()).toEqual(ids.map((id) => `W${id}:pdf`).sort());
		expect((await connection(db, "openscholar-c1")).syncCursor).toMatchObject({ stage: "pdfs", pdfs: { done: 150, missed: 0 } });
		// Records in parallel parts, then the PDF stage reads the collection again a hundred at a time.
		expect(openAlexRequests.length).toBeLessThanOrEqual(Math.ceil(150 / 100) + 1 + Math.ceil(150 / 100));
	});
}, 120_000);

it("withdraws a collection's works when the person who added it leaves, and imports it again if access returns", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await seed(db);
		const collection = { current: { version: "v1", ids: [2, 4] } as { version: string; ids: number[] } | "owner_left" };
		const { request } = services(collection);
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		const followed = await activeKeys(db, "openscholar-c1");
		const search = await activeKeys(db, "oa-search");

		collection.current = "owner_left";
		const failure = await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request }).catch((error: unknown) => error);
		expect(classifySourceError(failure)).toBe("owner_left");
		expect((await activeKeys(db, "openscholar-c1")).size).toBe(0);
		const [shared] = await db.select({ deleted: item.deleted }).from(item).where(eq(item.key, search.get("W2")!));
		const [own] = await db.select({ deleted: item.deleted }).from(item).where(eq(item.key, followed.get("W4")!));
		expect(shared?.deleted).toBe(0);
		expect(own?.deleted).toBe(1);

		// The same version comes back, yet the source was forgotten, so it imports in full.
		collection.current = { version: "v1", ids: [2, 4] };
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		expect([...(await activeKeys(db, "openscholar-c1")).keys()].sort()).toEqual(["W2", "W4"]);
		const [back] = await db.select({ deleted: item.deleted }).from(item).where(eq(item.key, followed.get("W4")!));
		expect(back?.deleted).toBe(0);
	});
}, 120_000);

it("finds a collection paper that has only a DOI on OpenAlex by it, and lists the ones OpenAlex doesn't have until it does", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await seed(db);
		const onOpenAlex = new Map([["10.1000/w5", 5]]);
		let version = "v1";
		const items = [
			{ itemId: "item-2", openalexId: "W2", doi: null },
			{ itemId: "item-5", openalexId: null, doi: "https://doi.org/10.1000/W5" },
			{ itemId: "item-6", openalexId: null, doi: "10.1000/w6" },
		];
		const request = (async (input: string | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (url.pathname === COLLECTION_ITEMS_PATH) {
				const body = JSON.parse(String(init?.body)) as { knownVersion: string | null };
				const base = { contractVersion: 1, version, name: "Reading list" };
				return Response.json(body.knownVersion === version ? { ...base, unchanged: true } : { ...base, items, nextCursor: null });
			}
			// An Openscholar that doesn't publish reports yet: the sync goes on as if none of the DOIs were one.
			if (url.pathname === REPORTS_PATH) return new Response("Not found", { status: 404 });
			const filter = url.searchParams.get("filter")!;
			const meta = (count: number) => ({ count, ...(url.searchParams.has("cursor") ? { next_cursor: null } : {}) });
			const dois = filter.match(/^doi:([^,]+)/u)?.[1]?.split("|");
			if (dois) {
				const results = dois.flatMap((doi) => (onOpenAlex.has(doi) ? [{ ...work(onOpenAlex.get(doi)!), doi: `https://doi.org/${doi}` }] : []));
				return Response.json({ meta: meta(results.length), results });
			}
			const ids = filter.match(/^ids\.openalex:([^,]+)/u)![1]!.split("|");
			return Response.json({ meta: meta(ids.length), results: ids.map((id) => work(Number(id.slice(1)))) });
		}) as typeof fetch;
		const issues = async () => (await db.select().from(sourceRecordIssue).where(eq(sourceRecordIssue.sourceConnectionKey, "openscholar-c1"))).map((row) => [row.sourceRecordKey, row.code]);

		const asked: (string | null)[] = [];
		const counting = (async (input: string | URL, init?: RequestInit) => {
			if (new URL(String(input)).pathname === COLLECTION_ITEMS_PATH) asked.push((JSON.parse(String(init?.body)) as { knownVersion: string | null }).knownVersion);
			return request(input, init);
		}) as typeof fetch;
		const result = await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: counting });
		expect([...(await activeKeys(db, "openscholar-c1")).keys()].sort()).toEqual(["W2", "W5"]);
		// The scan is saved under the works the DOIs resolved to, so a resumed scan never reads another list; Openscholar
		// is asked about its own version alone.
		const [saved] = await db.select({ cursor: sourceConnection.syncCursor }).from(sourceConnection).where(eq(sourceConnection.key, "openscholar-c1"));
		expect((saved!.cursor as { queryVersion: string }).queryVersion).toMatch(/^v1~[0-9a-f]{16}$/u);
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: counting });
		expect(asked).toEqual([null, "v1"]);
		expect(await issues()).toEqual([["doi:10.1000/w6", "doi_not_on_openalex"]]);
		expect(result.unresolved).toBe(1);

		// Once OpenAlex has it, the next sync brings it in and takes it off the list.
		onOpenAlex.set("10.1000/w6", 6);
		version = "v2";
		await syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request });
		expect([...(await activeKeys(db, "openscholar-c1")).keys()].sort()).toEqual(["W2", "W5", "W6"]);
		expect(await issues()).toEqual([]);
	});
}, 120_000);

it("makes a collection paper OpenAlex doesn't have from its DOI, makes it its work's once OpenAlex has it, and withdraws one that leaves", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await seed(db);
		const onOpenAlex = new Map<string, number>();
		let version = "v1";
		let gone = false;
		let items = [
			{ itemId: "item-2", openalexId: "W2", doi: null },
			{ itemId: "item-6", openalexId: null, doi: "10.1000/w6" },
			{ itemId: "item-7", openalexId: null, doi: "10.1000/w7" },
			{ itemId: "item-8", openalexId: null, doi: "10.1000/w8" },
			{ itemId: "item-9", openalexId: null as string | null, doi: "10.1000/w9" },
			{ itemId: "item-10", openalexId: null as string | null, doi: "10.1000/w10" },
			{ itemId: "item-11", openalexId: null as string | null, doi: "10.1000/w11" },
		];
		const request = (async (input: string | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (url.pathname === COLLECTION_ITEMS_PATH) {
				if (gone) return Response.json({ error: "owner_left" }, { status: 403 });
				const body = JSON.parse(String(init?.body)) as { knownVersion: string | null };
				const base = { contractVersion: 1, version, name: "Reading list" };
				return Response.json(body.knownVersion === version ? { ...base, unchanged: true } : { ...base, items, nextCursor: null });
			}
			const none = reportsAnswer(url, init);
			if (none) return none;
			const filter = url.searchParams.get("filter")!;
			const meta = (count: number) => ({ count, ...(url.searchParams.has("cursor") ? { next_cursor: null } : {}) });
			const dois = filter.match(/^doi:([^,]+)/u)?.[1]?.split("|");
			if (dois) {
				const results = dois.flatMap((doi) => (onOpenAlex.has(doi) ? [{ ...work(onOpenAlex.get(doi)!), doi: `https://doi.org/${doi}` }] : []));
				return Response.json({ meta: meta(results.length), results });
			}
			const ids = filter.match(/^ids\.openalex:([^,]+)/u)![1]!.split("|");
			return Response.json({ meta: meta(ids.length), results: ids.map((id) => work(Number(id.slice(1)))) });
		}) as typeof fetch;
		// The DOI lookup finds w6, w8 and w9, with the empty collections its payloads always carry; w7 is nowhere yet.
		const recordByDoi = async (doi: string) => (doi === "10.1000/w7" ? null : { itemType: "journalArticle", title: `Found by ${doi}`, DOI: doi, collections: [] });
		const sync = async () => syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request, recordByDoi });
		const issues = async () => (await db.select().from(sourceRecordIssue).where(eq(sourceRecordIssue.sourceConnectionKey, "openscholar-c1"))).map((row) => row.sourceRecordKey);

		const first = await sync();
		const made = await activeKeys(db, "openscholar-c1");
		expect([...made.keys()].sort()).toEqual(["W2", "doi:10.1000/w10", "doi:10.1000/w11", "doi:10.1000/w6", "doi:10.1000/w8", "doi:10.1000/w9"]);
		expect((await db.select({ title: item.title }).from(item).where(eq(item.key, made.get("doi:10.1000/w6")!)))[0]?.title).toBe("Found by 10.1000/w6");
		expect(await issues()).toEqual(["doi:10.1000/w7"]);
		expect(first.unresolved).toBe(1);

		// OpenAlex has w6 now, and the collection names w9's work itself: each same record becomes its work's. w8 left the
		// collection: it's withdrawn.
		onOpenAlex.set("10.1000/w6", 6);
		// Two DOIs that turn out to name one work leave one record of it.
		items = items
			.filter((entry) => entry.itemId !== "item-8")
			.map((entry) => (entry.itemId === "item-9" ? { ...entry, openalexId: "W9" } : ["item-10", "item-11"].includes(entry.itemId) ? { ...entry, openalexId: "W10" } : entry));
		version = "v2";
		await sync();
		const after = await activeKeys(db, "openscholar-c1");
		expect([...after.keys()].sort()).toEqual(["W10", "W2", "W6", "W9"]);
		expect([made.get("doi:10.1000/w10"), made.get("doi:10.1000/w11")]).toContain(after.get("W10"));
		expect(after.get("W6")).toBe(made.get("doi:10.1000/w6"));
		expect(after.get("W9")).toBe(made.get("doi:10.1000/w9"));
		expect(await issues()).toEqual(["doi:10.1000/w7"]);

		// A DOI record that's still one, and the works, all go when the library loses the collection.
		onOpenAlex.delete("10.1000/w6");
		items = [...items, { itemId: "item-8", openalexId: null, doi: "10.1000/w8" }];
		version = "v3";
		await sync();
		expect([...(await activeKeys(db, "openscholar-c1")).keys()]).toContain("doi:10.1000/w8");
		gone = true;
		await expect(sync()).rejects.toThrow(/owner_left|left|access/iu);
		expect([...(await activeKeys(db, "openscholar-c1")).keys()]).toEqual([]);
	});
}, 120_000);

it("links an Openscholar Report's supplements from Openscholar, never downloaded, and takes down one it stops offering (#949)", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await seed(db);
		// A DOI with "_" in it, beside one it would match as a pattern: one report's supplements are never the other's.
		const doi = "10.53832/team_a.0002";
		const other = "10.53832/teamxa.0002";
		const supplement = (id: string, file?: { name: string; type: string; bytes: number }) => ({ id, title: `Supplement ${id}`, description: "", url: file ? `https://openscholar.test/papers/R100002/supplements/${id}` : `https://osf.io/${id}`, ...(file && { file }) });
		const live = (supplements: object[], version: string) => ({
			state: "live", key: "R100002", doi, version, title: "Rainwater tanks", subtitle: "", type: "report", language: "en", date: "2026-11-10", licence: "CC BY 4.0",
			abstract: "Attendance in 40 schools.", authors: [{ name: "Achieng Otieno", orcid: null }], keywords: [], series: "Openscholar Reports",
			pageUrl: "https://openscholar.test/papers/R100002", pdfUrl: "https://openscholar.test/papers/R100002/report.pdf", supplements,
		});
		const reports = new Map<string, object>([
			[doi, live([supplement("s1", { name: "survey.csv", type: "text/csv", bytes: 500 }), supplement("s2")], "2026-12-02T08:00:00.000Z")],
			[other, { ...live([supplement("s1")], "2026-12-02T08:00:00.000Z"), key: "R100003", doi: other, pageUrl: "https://openscholar.test/papers/R100003", pdfUrl: null }],
		]);
		const version = "v1";
		const items = [{ itemId: "item-r", openalexId: null, doi }, { itemId: "item-o", openalexId: null, doi: other }];
		const request = (async (input: string | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (url.pathname === COLLECTION_ITEMS_PATH) {
				const body = JSON.parse(String(init?.body)) as { knownVersion: string | null };
				const base = { contractVersion: 1, version, name: "Reading list" };
				return Response.json(body.knownVersion === version ? { ...base, unchanged: true } : { ...base, items, nextCursor: null });
			}
			const answered = reportsAnswer(url, init, reports);
			if (answered) return answered;
			return Response.json({ meta: { count: 0 }, results: [] });
		}) as typeof fetch;
		vi.mocked(transport).mockReset().mockImplementation(async () => new TransportResponse(await createPdf("Rainwater tanks")));
		const attachmentProcessor = createOpenAlexAttachmentProcessor({ database: db, storage: new MemoryFileStorage(), maxPdfBytes: 20 * 1024 * 1024 });
		const sync = async () => syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request, recordByDoi: async () => null, attachmentProcessor });
		const child = async (key: string) => (await db.select({ url: item.url, linkMode: item.linkMode, contentType: item.contentType, filename: item.filename, deleted: item.deleted }).from(item).where(eq(item.key, key)))[0];

		await sync();
		const made = await activeKeys(db, "openscholar-c1");
		expect([...made.keys()].sort()).toEqual([`doi:${doi}`, `doi:${other}`, `doi:pdf:${doi}`, `doi:supplement:${doi}:s1`, `doi:supplement:${doi}:s2`, `doi:supplement:${other}:s1`]);
		// Each linked from where it is kept, tagged as the report's, and only the report's PDF downloaded.
		expect(await child(made.get(`doi:supplement:${doi}:s1`)!)).toMatchObject({ url: "https://openscholar.test/papers/R100002/supplements/s1", linkMode: "linked_url", contentType: "text/csv", filename: "survey.csv", deleted: 0 });
		expect(await child(made.get(`doi:supplement:${doi}:s2`)!)).toMatchObject({ url: "https://osf.io/s2", linkMode: "linked_url", deleted: 0 });
		expect(vi.mocked(transport).mock.calls.map(([url]) => String(url))).toEqual(["https://openscholar.test/papers/R100002/report.pdf"]);

		// Its author removed one on Openscholar: it goes here on the next sweep, the other stays.
		// The report's page is cached under its record's outbox rows (`readItemVersion`), so the record gets a new one
		// and its page stops listing the supplement. The QA of 3 December found it listed for 20 minutes after.
		const recordEvents = async () => (await db.select({ id: outbox.id }).from(outbox).where(and(eq(outbox.entityType, "item"), eq(outbox.entityKey, made.get(`doi:${doi}`)!)))).map(({ id }) => id).sort();
		const before = await recordEvents();
		reports.set(doi, live([supplement("s1", { name: "survey.csv", type: "text/csv", bytes: 500 })], "2026-12-03T08:00:00.000Z"));
		await sync();
		expect((await child(made.get(`doi:supplement:${doi}:s2`)!))?.deleted).toBe(1);
		expect((await child(made.get(`doi:supplement:${doi}:s1`)!))?.deleted).toBe(0);
		expect(await recordEvents()).not.toEqual(before);

		// Withdrawn, its supplements go with it, and the other report's stay.
		reports.set(doi, { state: "withdrawn", key: "R100002", doi, version: "2026-12-04T08:00:00.000Z" });
		await sync();
		expect((await child(made.get(`doi:supplement:${doi}:s1`)!))?.deleted).toBe(1);
		expect((await child(made.get(`doi:supplement:${other}:s1`)!))?.deleted).toBe(0);
	});
});

it("takes an Openscholar Report from Openscholar alone, with its PDF, and follows its correction, withdrawal and return", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await seed(db);
		const doi = "10.53832/openscholar-r.r100001";
		const live = (title: string, version: string) => ({
			state: "live", key: "R100001", doi, version, title, subtitle: "Evidence from three seasons", type: "report", language: "en", date: "2026-11-10", licence: "CC BY 4.0",
			abstract: "We measure maize yields on 640 plots.", authors: [{ name: "Chikondi Banda", orcid: null }], keywords: ["maize"], series: "Openscholar Reports",
			pageUrl: "https://openscholar.test/papers/R100001", pdfUrl: "https://openscholar.test/papers/R100001/report.pdf",
		});
		const reports = new Map<string, object>([[doi, live("Shade trees and maize yields", "2026-11-10T08:00:00.000Z")]]);
		let version = "v1";
		let items: { itemId: string; openalexId: string | null; doi: string | null }[] = [
			{ itemId: "item-2", openalexId: "W2", doi: null },
			{ itemId: "item-r", openalexId: null, doi },
			// The same report saved from OpenAlex too, once OpenAlex has indexed it: still one record, Openscholar's.
			{ itemId: "item-rw", openalexId: "W99", doi },
			{ itemId: "item-6", openalexId: null, doi: "10.1000/w6" },
		];
		const askedOfOpenAlex: string[] = [];
		const request = (async (input: string | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (url.pathname === COLLECTION_ITEMS_PATH) {
				const body = JSON.parse(String(init?.body)) as { knownVersion: string | null };
				const base = { contractVersion: 1, version, name: "Reading list" };
				return Response.json(body.knownVersion === version ? { ...base, unchanged: true } : { ...base, items, nextCursor: null });
			}
			const answered = reportsAnswer(url, init, reports);
			if (answered) return answered;
			const filter = url.searchParams.get("filter")!;
			const meta = (count: number) => ({ count, ...(url.searchParams.has("cursor") ? { next_cursor: null } : {}) });
			const dois = filter.match(/^doi:([^,]+)/u)?.[1]?.split("|");
			if (dois) {
				askedOfOpenAlex.push(...dois);
				// OpenAlex has the report too by now: it must never take the record over.
				const results = dois.flatMap((asked) => (asked === doi ? [{ ...work(99), doi: `https://doi.org/${doi}` }] : []));
				return Response.json({ meta: meta(results.length), results });
			}
			const ids = filter.match(/^ids\.openalex:([^,]+)/u)![1]!.split("|");
			return Response.json({ meta: meta(ids.length), results: ids.map((id) => work(Number(id.slice(1)))) });
		}) as typeof fetch;
		const lookedUp: string[] = [];
		const recordByDoi = async (asked: string) => {
			lookedUp.push(asked);
			return { itemType: "journalArticle", title: `Found by ${asked}`, DOI: asked, collections: [] };
		};
		vi.mocked(transport).mockReset().mockImplementation(async () => new TransportResponse(await createPdf("Shade trees and maize yields")));
		const pdfs = new MemoryFileStorage();
		const attachmentProcessor = createOpenAlexAttachmentProcessor({ database: db, storage: pdfs, maxPdfBytes: 20 * 1024 * 1024 });
		const sync = async () => syncOpenScholarCollection(await context(db, "openscholar-c1"), { service, fetch: request, recordByDoi, attachmentProcessor });
		const record = async (key: string) => (await db.select({ title: item.title, url: item.url, deleted: item.deleted }).from(item).where(eq(item.key, key)))[0];
		const issues = async () => (await db.select().from(sourceRecordIssue).where(eq(sourceRecordIssue.sourceConnectionKey, "openscholar-c1"))).map((row) => row.sourceRecordKey);

		await sync();
		const made = await activeKeys(db, "openscholar-c1");
		expect([...made.keys()].sort()).toEqual(["W2", "doi:10.1000/w6", `doi:${doi}`, `doi:pdf:${doi}`]);
		// Its record is Openscholar's: neither OpenAlex nor the DOI lookup was asked about it, and it isn't listed as missing.
		expect(askedOfOpenAlex).toEqual(["10.1000/w6"]);
		expect(lookedUp).toEqual(["10.1000/w6"]);
		expect(await issues()).toEqual([]);
		const reportKey = made.get(`doi:${doi}`)!;
		expect(await record(reportKey)).toMatchObject({ title: "Shade trees and maize yields: Evidence from three seasons", url: "https://openscholar.test/papers/R100001" });
		// Its PDF is downloaded from Openscholar and hosted here, cover and all.
		expect((await record(made.get(`doi:pdf:${doi}`)!))?.url).toMatch(/^http:\/\/storage\.local\/public\/.+\/document\.pdf$/u);
		expect(vi.mocked(transport).mock.calls.map(([url]) => String(url))).toEqual(["https://openscholar.test/papers/R100001/report.pdf"]);
		expect(pdfs.publicFiles.size).toBe(2);

		// Corrected on Openscholar while the collection itself is unchanged: the next sweep brings the correction.
		reports.set(doi, live("Shade trees and maize yields, corrected", "2026-11-11T09:00:00.000Z"));
		await sync();
		expect((await record(reportKey))?.title).toBe("Shade trees and maize yields, corrected: Evidence from three seasons");
		expect((await activeKeys(db, "openscholar-c1")).get(`doi:${doi}`)).toBe(reportKey);

		// Withdrawn on Openscholar: withdrawn here on the next sweep, record and PDF, and still not OpenAlex's. The team
		// had corrected a field of the record: a scan would leave such a record public, a withdrawn report never is.
		await db.insert(itemFieldOverride).values({ itemKey: reportKey, field: "title", value: "The team's own title", sourceValue: "Shade trees and maize yields, corrected: Evidence from three seasons", sourceConnectionKey: "openscholar-c1" });
		await db.update(item).set({ title: "The team's own title" }).where(eq(item.key, reportKey));
		reports.set(doi, { state: "withdrawn", key: "R100001", doi, version: "2026-11-12T09:00:00.000Z" });
		await sync();
		expect([...(await activeKeys(db, "openscholar-c1")).keys()].sort()).toEqual(["W2", "doi:10.1000/w6"]);
		expect((await record(reportKey))?.deleted).toBe(1);
		expect((await db.select({ deleted: item.deleted }).from(item).where(eq(item.parentItem, reportKey))).map((row) => row.deleted)).toEqual([1]);
		expect(await issues()).toEqual([`doi:${doi}`]);
		// Its hosted PDF is deleted: the file is public, and Openscholar took the report down.
		expect(pdfs.publicFiles.size).toBe(0);

		// Reinstated, it comes back when the collection is next read whole, as the same record.
		reports.set(doi, live("Shade trees and maize yields, corrected", "2026-11-11T09:00:00.000Z"));
		version = "v2";
		await sync();
		const back = await activeKeys(db, "openscholar-c1");
		expect([...back.keys()].sort()).toEqual(["W2", "doi:10.1000/w6", `doi:${doi}`, `doi:pdf:${doi}`]);
		// Public again, and still with the title the team gave it.
		expect(back.get(`doi:${doi}`)).toBe(reportKey);
		expect(await record(reportKey)).toMatchObject({ title: "The team's own title", deleted: 0 });
		expect((await db.select({ deleted: item.deleted }).from(item).where(eq(item.parentItem, reportKey))).map((row) => row.deleted)).toEqual([0]);
		expect(pdfs.publicFiles.size).toBe(2);
		expect(askedOfOpenAlex.filter((asked) => asked === doi)).toEqual([]);

		// Taken out of the collection, the report and its PDF both go.
		items = items.filter((entry) => entry.doi !== doi);
		version = "v3";
		await sync();
		expect([...(await activeKeys(db, "openscholar-c1")).keys()].sort()).toEqual(["W2", "doi:10.1000/w6"]);
		// Its stored PDF is deleted too: a withdrawal on Openscholar no longer reaches a community that let it go.
		expect(pdfs.publicFiles.size).toBe(0);
	});
}, 120_000);
