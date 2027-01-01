import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { createPdf } from "../helpers/file-storage";
import { ObjectStorageFake } from "../helpers/object-storage";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";
import { libraryConfigSchema, type LibraryServerConfig } from "@/config/library-config/schema";
import type { Client } from "pg";
import type { Database } from "@/db/database-schema";
import { maximalLibraryConfig } from "../fixtures/library-config";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/actions", () => ({ areLinksValid: vi.fn() }));
vi.mock("@/db", () => ({ getDatabaseForConfig: vi.fn() }));
vi.mock("@/config/library-config/server", () => ({ getLibraryConfig: vi.fn() }));
vi.mock("@/app/api/collections/data", () => ({ getCollections: async () => [] }));
vi.mock("@/app/api/cache", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/app/api/cache")>()),
	getCachedItem: async (key: string) => (await import("@/app/api/item/[key]/route")).getItem(key),
}));
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("@/i18n/server", () => ({ getRuntimeRequestLocale: async () => "en-GB" }));

import { browsePageOf, readBrowsePage, readBrowseYear, readBrowseYears } from "@/lib/browse-records";
import { getDatabaseForConfig } from "@/db";
import { databaseFor } from "@/db/postgres";
import { getLibraryConfig } from "@/config/library-config/server";
import { GET, getItem } from "@/app/api/item/[key]/route";
import { GET as readCitation } from "@/app/api/item/[key]/citation/route";
import { GET as downloadFile } from "@/app/api/item/[key]/download/[attachmentKey]/route";
import * as publicFetch from "@/lib/public-fetch";
import { readCitationRecordsByKeys, readPublicLibraryKeys } from "@/lib/library-export-records";
import { exportCitationItems } from "@/lib/citation-export";
import { publicKeys } from "@/lib/public-item-visibility";
import { getPublicItemCard, getPublicItemCards, getPublicItemCovers } from "@/lib/public-item-card";
import { readPublicIdentifiers } from "@/lib/publication/public-identifiers";
import { lookUpOpenAccess } from "@/lib/open-access-lookup";
import { OpenAlexClient } from "@/lib/source-ingestion/openalex/client";
import { publicationTestConfig } from "../fixtures/publication-config";
import { getPublicItemLinksForKeys } from "@/lib/links/item-links";
import { generateFullSearchProjectionPlans, generateSearchProjectionPlans, publicItemFrom, readPublicItems } from "@/lib/search-index/projection";
import { createNativeCollection } from "@/lib/admin/native-collection-service";
import { createNativeItemDraft } from "@/lib/admin/native-item-service";

const config = libraryConfigSchema.parse(maximalLibraryConfig);
config.content.tags.hidden = ["hidden"];

afterEach(() => vi.unstubAllGlobals());

// Citation reads use the real formatter and must not need an external service.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); })));

async function citation(key: string) {
	const response = await readCitation(new NextRequest(`https://library.example.org/api/item/${key}/citation`), { params: Promise.resolve({ key }) });
	expect(response.headers.get("cache-control")).toBe("no-store");
	expect(response.status).toBe(200);
	return (await response.json()).citations?.apa.text ?? null;
}

function read(key: string) {
	return GET(new NextRequest(`https://library.example.org/api/item/${key}`), { params: Promise.resolve({ key }) });
}

async function openAccessRound(database: Database, config: LibraryServerConfig) {
	const client = new OpenAlexClient({ apiKey: "test-key" });
	const lookup = vi.spyOn(client, "openAccessByDoi").mockResolvedValue(new Map());
	const records = await lookUpOpenAccess({ database, client, config });
	return { records, dois: lookup.mock.calls.flatMap(([dois]) => dois).sort() };
}

async function screenOut(client: Client, key: string) {
	await client.query(`INSERT INTO "itemReading" ("itemKey", "studyType", "typeConfidence", "typedBy", "pooled", "region", "effects", "input", "contentHash", "questionSet", "model", "screenedOut")
		VALUES ($1, 'review', 0.9, 'metadata', 0.6, 'UK', 0.2, 'abstract', 'test', 1, 'fixture', true)`, [key]);
}

async function seedPublicRecord(client: Client) {
	const rows = [
		["PUBAAAAA", "Report", null, 0, "Published title"],
		["CHILDDDD", "Attachment", "PUBAAAAA", 0, "Published PDF"],
		["SECRETAA", "Attachment", "PUBAAAAA", 0, "Hidden PDF"],
		["DELETEDD", "Attachment", "PUBAAAAA", 1, "Removed PDF"],
		["HIDDENNN", "Report", null, 0, "Hidden publication"],
	];
	for (const [key, itemType, parentItem, deleted, title] of rows) {
		await client.query('INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, \'native\', $1)', [key]);
		await client.query('INSERT INTO "item" ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "deleted", "title", "fullTextPDF") VALUES ($1, \'native\', $1, $2, $3, $4, $5, $6)', [key, itemType, parentItem, deleted, title, parentItem ? `${title} text` : null]);
	}
	// Only a note with a publish tag is public; a working note's text must never be sent.
	await client.query(`INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ('NTEPUBAA', 'native', 'NTEPUBAA'), ('NTEPRIVA', 'native', 'NTEPRIVA')`);
	await client.query(`INSERT INTO "item" ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "deleted", "note") VALUES ('NTEPUBAA', 'native', 'NTEPUBAA', 'Note', 'PUBAAAAA', 0, '<p>Shown note</p>'), ('NTEPRIVA', 'native', 'NTEPRIVA', 'Note', 'PUBAAAAA', 0, '<p>Private note</p>')`);
	await client.query('INSERT INTO "tag" ("name") VALUES (\'Hidden\'), (\'Education\'), (\'publish-record\'), (\'_cites\')');
	await client.query('INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES (\'NTEPUBAA\', \'publish-record\'), (\'NTEPRIVA\', \'_cites\')');
	await client.query('INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES (\'HIDDENNN\', \'Hidden\'), (\'SECRETAA\', \'Hidden\'), (\'PUBAAAAA\', \'Education\')');
	await client.query(`UPDATE item SET extra = 'Research summary' WHERE key = 'PUBAAAAA'`);
	await client.query(`UPDATE item SET "DOI" = '10.5555/secret' WHERE key = 'HIDDENNN'`);
	await client.query(`INSERT INTO tag (name) VALUES ('_r:doi')`);
	await client.query(`INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('CHILDDDD', '_r:doi'), ('SECRETAA', '_r:doi'), ('DELETEDD', '_r:doi')`);
	await client.query(`UPDATE item SET url = 'https://doi.org/10.5555/' || lower(key) WHERE "parentItem" = 'PUBAAAAA'`);
	await client.query('INSERT INTO "itemLink" ("fromKey", "toKey", "kind", "origin") VALUES (\'PUBAAAAA\', \'HIDDENNN\', \'related\', \'manual\')');
}

function download(attachmentKey: string, key = "PUBAAAAA") {
	return downloadFile(new NextRequest(`https://library.example.org/lib/${key}/download/${attachmentKey}`), {
		params: Promise.resolve({ key, attachmentKey }),
	});
}

it("serves the requested PDF with its title while record links are locked", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const url = new URL("https://example.org/paper.pdf");
		const contentType = "application/pdf";
		await client.query(`UPDATE item SET url = $1, "contentType" = $2, "linkMode" = 'linked_url' WHERE key = 'CHILDDDD'`, [url.href, contentType]);
		const data = await createPdf("Original article");
		const reader = await database.$client.connect();
		const queries = vi.spyOn(reader, "query");
		const fetchFile = vi.spyOn(publicFetch, "fetchPublicFile").mockResolvedValue({ url, contentType, data });
		try {
			vi.mocked(getLibraryConfig).mockResolvedValue(config);
			vi.mocked(getDatabaseForConfig).mockResolvedValue(databaseFor(reader));
			await reader.query("SET lock_timeout = '500ms'");
			await client.query('BEGIN; LOCK TABLE "itemLink" IN ACCESS EXCLUSIVE MODE');
			queries.mockClear();
			const response = await download("CHILDDDD");
			expect(queries).toHaveBeenCalledTimes(1);
			expect(response.status).toBe(200);
			expect(fetchFile.mock.calls.map(([file]) => file.href)).toEqual([url.href]);
			expect(response.headers.get("content-type")).toBe(contentType);
			expect(response.headers.get("link")).toBe(`<${new URL("/lib/PUBAAAAA", config.identity.baseUrl)}>; rel="canonical"`);
			expect(response.headers.get("attachment-key")).toBe("CHILDDDD");
			const pdf = await PDFDocument.load(await response.arrayBuffer());
			expect(pdf.getTitle()).toBe("Published PDF");
			expect(pdf.getPageCount()).toBe(1);
			fetchFile.mockRejectedValueOnce(new Error("File unavailable"));
			expect((await download("CHILDDDD")).headers.get("location")).toBe(url.href);
		} finally {
			vi.mocked(getDatabaseForConfig).mockReset();
			vi.mocked(getLibraryConfig).mockReset();
			queries.mockRestore();
			fetchFile.mockRestore();
			await client.query("ROLLBACK");
			reader.release();
		}
	});
});

// A supplement's Download (#1039 review): a picture its source would show in the tab still saves, and the reader stays on the record.
it("saves a file a browser would show when Download asks, and leaves one its source already saves to the source", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const url = "https://example.org/figure.png";
		await client.query(`UPDATE item SET url = $1, "contentType" = 'image/png', "linkMode" = 'linked_url', filename = 'figure.png' WHERE key = 'CHILDDDD'`, [url]);
		const bytes = new Uint8Array([137, 80, 78, 71]);
		const request = vi.spyOn(publicFetch, "publicRequest").mockResolvedValue(new Response(bytes, { headers: { "Content-Type": "image/png", "Content-Length": "4" } }) as never);
		const reader = await database.$client.connect();
		const saved = (key: string) => downloadFile(new NextRequest(`https://library.example.org/lib/PUBAAAAA/download/${key}?download`), { params: Promise.resolve({ key: "PUBAAAAA", attachmentKey: key }) });
		try {
			vi.mocked(getLibraryConfig).mockResolvedValue(config);
			vi.mocked(getDatabaseForConfig).mockResolvedValue(databaseFor(reader));
			const response = await saved("CHILDDDD");
			expect(response.status).toBe(200);
			expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="figure.png"/u);
			expect(response.headers.get("content-type")).toBe("image/png");
			expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
			// Without Download it opens from its source, as before.
			expect((await download("CHILDDDD")).headers.get("location")).toBe(url);
			// A compressed answer arrives decoded, so its length isn't passed on.
			request.mockResolvedValueOnce(new Response(bytes, { headers: { "Content-Type": "image/png", "Content-Encoding": "gzip", "Content-Length": "2" } }) as never);
			const decoded = await saved("CHILDDDD");
			expect(decoded.headers.get("content-length")).not.toBe("2");
			expect(new Uint8Array(await decoded.arrayBuffer())).toEqual(bytes);
			request.mockResolvedValueOnce(new Response("a,b", { headers: { "Content-Disposition": "attachment; filename=data.csv" } }) as never);
			expect((await saved("CHILDDDD")).headers.get("location")).toBe(url);
		} finally {
			vi.mocked(getDatabaseForConfig).mockReset();
			vi.mocked(getLibraryConfig).mockReset();
			request.mockRestore();
			reader.release();
		}
	});
});

it("serves a PDF the library stores from wherever its storage keeps it, whichever address was saved", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const { url: supabase, publicBucket } = config.services.storage;
		const moved = { ...config, services: { ...config.services, storage: { ...config.services.storage, r2: { endpoint: "https://r2.example.org", accessKeyId: "id", secretAccessKey: "secret", publicBucket: "files", privateBucket: "private", publicUrl: "https://files.example.org" } } } };
		const storage = new ObjectStorageFake({ r2: "r2.example.org", supabase: new URL(supabase).host });
		vi.stubGlobal("fetch", storage.fetch);
		vi.mocked(getLibraryConfig).mockResolvedValue({ ...moved, revision: "files-in-r2", updatedAt: new Date(Date.parse(config.updatedAt) + 1_000).toISOString() });
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		const file = `${publicBucket}/W1:pdf/document.pdf`;
		const stored = { bytes: new Uint8Array(await createPdf("Stored article")), contentType: "application/pdf" };
		const addresses = [`${supabase}/storage/v1/object/public/${file}`, `https://files.example.org/${publicBucket}/W1%3Apdf/document.pdf`];
		const save = (address: string) => client.query(`UPDATE item SET url = $1, "contentType" = 'application/pdf' WHERE key = 'CHILDDDD'`, [address]);
		for (const place of [storage.supabase, storage.r2]) {
			storage.supabase.clear();
			place.set(place === storage.r2 ? `files/${file}` : file, stored);
			for (const address of addresses) {
				await save(address);
				const response = await download("CHILDDDD");
				expect(response.status).toBe(200);
				expect((await PDFDocument.load(await response.arrayBuffer())).getTitle()).toBe("Published PDF");
			}
		}
		// Taken down: the reader goes back to the record, never to the saved address, which may still send the file.
		storage.r2.clear();
		for (const address of addresses) {
			await save(address);
			expect((await download("CHILDDDD")).headers.get("location")).toBe(`${new URL("/lib/PUBAAAAA?error=PDFNotFound", config.identity.baseUrl)}`);
		}
		// One that can't take a title goes out as it is.
		storage.r2.set(`files/${file}`, { bytes: new TextEncoder().encode("%PDF- unreadable"), contentType: "application/pdf" });
		expect(await (await download("CHILDDDD")).text()).toBe("%PDF- unreadable");
	});
});

it("checks the public parent and the requested attachment again on each download", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		vi.mocked(getLibraryConfig).mockResolvedValue(config);
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		const back = new URL("/lib/PUBAAAAA?error=PDFNotFound", config.identity.baseUrl).href;
		for (const key of ["SECRETAA", "DELETEDD", "NTEPRIVA", "MISSINGA"]) {
			expect((await download(key)).headers.get("location")).toBe(back);
		}
		expect((await download("CHILDDDD", "HIDDENNN")).status).toBe(404);
		await client.query(`DELETE FROM "itemToTag" WHERE "itemKey" = 'HIDDENNN'`);
		const other = await download("CHILDDDD", "HIDDENNN");
		expect(other.headers.get("location")).toBe(new URL("/lib/HIDDENNN?error=PDFNotFound", config.identity.baseUrl).href);
		await client.query(`UPDATE item SET "linkMode" = 'imported_file' WHERE key = 'CHILDDDD'`);
		await client.query(`UPDATE item SET "fileAccess" = '{"mode":"private"}' WHERE key = 'PUBAAAAA'`);
		expect((await download("CHILDDDD")).headers.get("location")).toBe(back);
		// A publisher's identifier is still public when the library holds back its own files.
		await client.query(`UPDATE item SET "linkMode" = 'linked_url' WHERE key = 'CHILDDDD'`);
		expect((await download("CHILDDDD")).headers.get("location")).toBe("https://doi.org/10.5555/childddd");
		await screenOut(client, "PUBAAAAA");
		expect((await download("CHILDDDD")).status).toBe(404);
	});
});

it("offers the same stored files, supplements and published links as the record page", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		vi.mocked(getLibraryConfig).mockResolvedValue(config);
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		const url = "https://example.org/results.csv";
		const back = new URL("/lib/PUBAAAAA?error=PDFNotFound", config.identity.baseUrl).href;
		const check = async (visible: boolean) => {
			const [record] = await readPublicItems(database, ["PUBAAAAA"], config);
			const file = record.attachmentsData?.find(attachment => attachment.key === "CHILDDDD");
			expect(file?.url).toBe(visible ? url : undefined);
			expect((await download("CHILDDDD")).headers.get("location")).toBe(file?.url ?? back);
		};
		await client.query(`DELETE FROM "itemToTag" WHERE "itemKey" = 'CHILDDDD'`);
		await client.query(`UPDATE item SET url = $1, "contentType" = 'text/csv', "linkMode" = 'imported_file' WHERE key = 'CHILDDDD'`, [url]);
		for (const [until, visible] of [["2999-01-01", false], ["2001-01-01", true]] as const) {
			await client.query(`UPDATE item SET "fileAccess" = $1 WHERE key = 'PUBAAAAA'`, [{ mode: "embargo", until }]);
			await check(visible);
		}
		await client.query(`UPDATE item SET "linkMode" = 'linked_url' WHERE key = 'CHILDDDD'`);
		await check(false);
		await client.query(`INSERT INTO tag (name) VALUES ('_r:supplement')`);
		for (const tag of ["_r:supplement", "publish-record"]) {
			await client.query(`INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('CHILDDDD', $1)`, [tag]);
			await check(true);
			await client.query(`DELETE FROM "itemToTag" WHERE "itemKey" = 'CHILDDDD'`);
		}
	});
});

it("indexes an unfiled record from its PDF while the folder catalog is locked", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const reader = await database.$client.connect();
		try {
			await reader.query("SET lock_timeout = '500ms'");
			await client.query("BEGIN; LOCK TABLE collection IN ACCESS EXCLUSIVE MODE");
			const plans = await Array.fromAsync(generateSearchProjectionPlans(databaseFor(reader), config, [
				{ entityType: "item", entityKey: "CHILDDDD" },
			]));
			expect(plans).toMatchObject([{
				documents: [{ key: "PUBAAAAA", collections: [], collectionsAncestry: [] }],
				deleteKeys: ["CHILDDDD"],
				removedRecordKeys: [],
			}]);
		} finally {
			reader.release();
			await client.query("ROLLBACK");
		}
	});
});

it("paginates public records by publication date, including unknown months and pages past the end", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const february = Array.from({ length: 497 }, (_, i) =>
			"BRWS" + String(i).padStart(4, "0").replace(/\d/g, (digit) => "ABCDEFGHIJ"[Number(digit)]!),
		);
		const dates = new Map([
			["BADMNTHA", "2018-00"], ["BADMNTHB", "2018-13"], ["TEXTMNTH", "May 2018"],
			["MANYDATE", "(2019) 2018-02"], ["UNDATEDA", ""], ["SCREENED", "2018-03"],
		]);
		for (const key of february) dates.set(key, "2018-02");
		await client.query(`
			INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey")
			SELECT id, 'native', id FROM unnest($1::text[]) AS id
		`, [[...dates.keys()]]);
		await client.query(`
			INSERT INTO item ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", title, date)
			SELECT id, 'native', id, 'Report', id, date FROM unnest($1::text[], $2::text[]) AS records(id, date)
		`, [[...dates.keys()], [...dates.values()]]);
		await client.query("UPDATE item SET date = '2018-04' WHERE key = 'HIDDENNN'");
		await screenOut(client, "SCREENED");
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		try {
			expect(await readBrowseYears(config)).toEqual({
				years: [{ year: 2019, records: 1 }, { year: 2018, records: 500 }], undated: 2,
			});
			const pastEnd = await readBrowsePage(config, null, browsePageOf("99999999999999999999"));
			expect(pastEnd).toMatchObject({ cards: [], total: 2, pages: 1 });
			expect(await readBrowseYear(config, 2018)).toMatchObject({ split: null });
			await client.query("UPDATE item SET date = '2018-10' WHERE key = 'UNDATEDA'");
			expect(await readBrowseYear(config, 2018)).toMatchObject({
				newer: { href: "/browse/2019" }, older: null,
				split: { months: [{ month: 10, records: 1 }, { month: 2, records: 497 }], unknown: 3 },
			});
			const second = await readBrowsePage(config, 2018, 2, 2);
			expect(second).toMatchObject({ months: [10, 2], total: 497, pages: 5 });
			expect(second.cards.map((card) => card.key)).toEqual(february.slice(100, 200));
			const unknown = await readBrowsePage(config, 2018, 1, "unknown");
			expect(unknown.cards.map((card) => card.key)).toEqual(["BADMNTHB", "BADMNTHA", "TEXTMNTH"]);
			expect((await readBrowsePage(config, 2018, 1, 3)).total).toBe(0);
		} finally {
			vi.mocked(getDatabaseForConfig).mockReset();
		}
	});
});

it("walks through deleted folders and rejects cycles for public, single-batch and multi-batch reads", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const root = await createNativeCollection(database, { name: "Root", parentCollection: null });
		const middle = await createNativeCollection(database, { name: "Middle", parentCollection: root.key });
		const leaf = await createNativeCollection(database, { name: "Leaf", parentCollection: middle.key });
		await client.query('INSERT INTO "itemToCollection" ("itemKey", "collectionKey") VALUES ($1, $2)', ["PUBAAAAA", leaf.key]);
		await client.query('UPDATE collection SET deleted = 1, "deletedAt" = now() WHERE key = $1', [middle.key]);
		const indexed = async (batchSize: number) => {
			const plans = await Array.fromAsync(generateSearchProjectionPlans(database, config, [
				{ entityType: "item", entityKey: "CHILDDDD" },
			], batchSize));
			return plans.flatMap(plan => plan.documents);
		};
		const reads = [() => readPublicItems(database, ["PUBAAAAA"], config), () => indexed(2), () => indexed(1)];
		for (const read of reads) {
			expect(await read()).toMatchObject([{
				key: "PUBAAAAA", collections: [leaf.key], collectionsAncestry: [root.key, leaf.key].sort(),
			}]);
		}
		await client.query('UPDATE collection SET "parentCollection" = $1 WHERE key = $2', [leaf.key, root.key]);
		for (const read of reads) {
			await expect(read()).rejects.toThrow(`Collection hierarchy contains a cycle at ${leaf.key}`);
		}
	});
});

it("orders additions by first community publication, falling back to creation for older records", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		await client.query(`UPDATE item SET date = '2001', "dateAdded" = '2010-01-01', "createdAt" = '2020-01-01T00:00:00Z' WHERE key = 'PUBAAAAA'`);
		const projection = async () => {
			const [plan] = await Array.fromAsync(generateSearchProjectionPlans(database, config, [{ entityType: "item", entityKey: "PUBAAAAA" }]));
			return plan.documents[0];
		};
		await client.query(`UPDATE "notificationItem" SET "firstPublishedAt" = '2024-02-03T10:20:30Z' WHERE "itemKey" = 'PUBAAAAA'`);
		expect(await projection()).toMatchObject({ year: "2001", communityAddedAt: "2024-02-03T10:20:30.000Z" });
		await client.query(`DELETE FROM "notificationItem" WHERE "itemKey" = 'PUBAAAAA'`);
		expect((await projection()).communityAddedAt).toBe("2020-01-01T00:00:00.000Z");
	});
});

it("finds the same ancestors for an attachment, overlapping folder edits and a full rebuild", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		const root = await createNativeCollection(database, { name: "Root", parentCollection: null });
		const child = await createNativeCollection(database, { name: "Child", parentCollection: root.key });
		await client.query('INSERT INTO "itemToCollection" ("itemKey", "collectionKey") VALUES ($1, $2)', ["PUBAAAAA", child.key]);
		const attachment = { entityType: "item", entityKey: "CHILDDDD" } as const;
		const [single] = await Array.fromAsync(generateSearchProjectionPlans(database, config, [attachment]));
		expect(single.documents).toMatchObject([{
			key: "PUBAAAAA",
			collections: [child.key],
			collectionsAncestry: [root.key, child.key].sort(),
		}]);
		const branch = { entityType: "collection", entityKey: root.key } as const;
		const [wholeBranch] = await Array.fromAsync(generateSearchProjectionPlans(database, config, [branch]));
		expect(wholeBranch.documents).toStrictEqual(single.documents);
		const batches = await Array.fromAsync(generateSearchProjectionPlans(database, config, [
			branch,
			{ entityType: "collection", entityKey: child.key },
			attachment,
			{ entityType: "item", entityKey: "ABSENTAA" },
		], 1));
		expect(batches.flatMap(plan => plan.deleteKeys)).toEqual(["ABSENTAA", "CHILDDDD"]);
		expect(batches.flatMap(plan => plan.documents)).toStrictEqual(single.documents);
		const rebuild = await Array.fromAsync(generateFullSearchProjectionPlans(database, config, 1));
		expect(rebuild.flatMap(plan => plan.documents).filter(row => row.key === "PUBAAAAA")).toStrictEqual(single.documents);
		await client.query("DELETE FROM collection WHERE key = $1", [child.key]);
		const missing = { entityType: "collection", entityKey: child.key } as const;
		expect(await Array.fromAsync(generateSearchProjectionPlans(database, config, [missing]))).toEqual([]);
		expect(await readPublicItems(database, ["PUBAAAAA"], config)).toMatchObject([{ collections: [], collectionsAncestry: [] }]);
	});
});

it("looks up only the DOI readers see, skipping hidden records, hidden attachments and conflicts", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await seedPublicRecord(client);
		// A mixed-case tag surrounded by whitespace still identifies a DOI.
		await client.query(`INSERT INTO tag (name) VALUES (E'\\t_R:DOI ')`);
		await client.query(`UPDATE "itemToTag" SET "tagName" = E'\\t_R:DOI ' WHERE "itemKey" = 'CHILDDDD' AND "tagName" = '_r:doi'`);
		const [record] = await readPublicItems(database, ["PUBAAAAA"], config);
		expect(record.DOI).toBe("10.5555/childddd");
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		const [exported] = await readCitationRecordsByKeys(config, ["PUBAAAAA"]);
		expect(exported.DOI).toBe(record.DOI);
		expect((await getPublicItemCard(database, "PUBAAAAA", config))?.DOI).toBe(record.DOI);
		expect(await openAccessRound(database, config)).toEqual({ records: 2, dois: [record.DOI] });

		await client.query(`UPDATE item SET "DOI" = '10.5555/conflict', revision = revision + 1 WHERE key = 'PUBAAAAA'`);
		expect((await readPublicItems(database, ["PUBAAAAA"], config))[0].DOI).toBeNull();
		expect(await openAccessRound(database, config)).toEqual({ records: 1, dois: [] });

		await client.query(`UPDATE item SET "DOI" = NULL, revision = revision + 1 WHERE key = 'PUBAAAAA'`);
		await screenOut(client, "PUBAAAAA");
		expect(await readPublicItems(database, ["PUBAAAAA"], config)).toEqual([]);
		expect(await openAccessRound(database, config)).toEqual({ records: 1, dois: [] });
	});
});

it("reads committed publications before indexing, and immediately respects edits, removal and hidden records", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		vi.mocked(getLibraryConfig).mockResolvedValue(config);
		const draft = await createNativeItemDraft(database, { itemType: "Report", title: "Private working draft" });
		expect((await read(draft.itemKey)).status).toBe(404);
		await seedPublicRecord(client);
		const root = await createNativeCollection(database, { name: "Root", parentCollection: null });
		const child = await createNativeCollection(database, { name: "Child", parentCollection: root.key });
		await createNativeCollection(database, { name: "Unrelated", parentCollection: null });
		await client.query(`UPDATE item SET "fullTextPDF" = 'Stray text on a parent' WHERE key = 'PUBAAAAA'`);
		await client.query('INSERT INTO "itemToCollection" ("itemKey", "collectionKey") VALUES ($1, $2)', ["PUBAAAAA", child.key]);
		await client.query('INSERT INTO "itemInstitution" ("itemKey", "institutionName") VALUES (\'PUBAAAAA\', \'Learning Lab\')');
		const response = await read("PUBAAAAA");
		expect(response.status).toBe(200);
		const publication = (await response.json()).item;
		// The batch read drops hidden and unpublished records and matches the single read.
		const batch = await readPublicItems(database, ["HIDDENNN", "PUBAAAAA", draft.itemKey], config);
		expect(batch.map(item => item.key)).toEqual(["PUBAAAAA"]);
		expect(batch[0].collectionsAncestry).toEqual(publication.collectionsAncestry);
		expect(publication.title).toBe("Published title");
		expect(publication.DOI).toBe("10.5555/childddd");
		expect(await citation("PUBAAAAA")).toContain("10.5555/childddd");
		expect((await getPublicItemCards(database, ["PUBAAAAA", "HIDDENNN", "CHILDDDD"], config)).map(card => [card.key, card.DOI])).toEqual([["PUBAAAAA", "10.5555/childddd"]]);
		const exportRecords = await readCitationRecordsByKeys(config, await readPublicLibraryKeys(config, 10));
		expect(exportRecords.map(record => [record.key, record.DOI])).toEqual([["PUBAAAAA", "10.5555/childddd"]]);
		const citationResponse = await readCitation(new NextRequest("https://library.example.org/api/item/PUBAAAAA/citation"), { params: Promise.resolve({ key: "PUBAAAAA" }) });
		const citationData = await citationResponse.json();
		expect(citationData.record).toMatchObject({ keyword: "Education", note: "Research summary" });
		expect([publication, exportRecords[0]].map(record =>
			exportCitationItems([record], "bibtex", config.citations.showUrl ? config.identity.baseUrl : undefined),
		)).toEqual([citationData.citations.bibtex.text, citationData.citations.bibtex.text]);
		expect(publication.collections).toEqual([child.key]);
		expect(publication.collectionsAncestry).toEqual([child.key, root.key].sort());
		expect(await citation("PUBAAAAA")).toContain("Published title");
		const links = await getPublicItemLinksForKeys(database, ["PUBAAAAA", "HIDDENNN"], { hiddenTags: ["hidden"] });
		expect(links.get("PUBAAAAA")?.related ?? []).toEqual([]);
		expect(links.get("HIDDENNN")?.related).toEqual(["PUBAAAAA"]);
		expect(publication.institution).toEqual(["Learning Lab"]);
		expect(publication.links).toEqual({ cites: [], citedBy: [], related: [] });
		expect(publication.attachmentsData.map((attachment: { key: string }) => attachment.key)).toEqual(["CHILDDDD", "NTEPUBAA"]);
		expect(JSON.stringify(publication)).not.toContain("Private note");
		expect(publication.fullTextPDFs).toBeUndefined();
		expect(publication).not.toHaveProperty("fullTextPDF");
		expect(batch[0]).not.toHaveProperty("fullTextPDFs");
		expect((await getItem("PUBAAAAA")).item).not.toHaveProperty("fullTextPDFs");
		const indexedPages = async (fullText: boolean) => {
			const library = { ...config, search: { ...config.search, fullText } };
			for await (const plan of generateFullSearchProjectionPlans(database, library)) {
				const record = plan.documents.find(row => row.key === "PUBAAAAA");
				if (record) return publicItemFrom(record, library)?.fullTextPDFs;
			}
		};
		expect(await indexedPages(true)).toEqual([{ key: "CHILDDDD", fullTextPDF: [{ page: 1, text: "Published PDF text" }] }]);
		// Without full-text search the page text is not indexed; page numbers still mark the PDF.
		expect(await indexedPages(false)).toEqual([{ key: "CHILDDDD", fullTextPDF: [{ page: 1 }] }]);
		expect(response.headers.get("cache-control")).toBe("no-store");
		await client.query(`UPDATE item SET "DOI" = '10.5555/conflicting-parent' WHERE key = 'PUBAAAAA'`);
		expect((await (await read("PUBAAAAA")).json()).item.DOI).toBeNull();
		expect(await citation("PUBAAAAA")).not.toContain("10.5555/");
		expect((await getPublicItemCard(database, "PUBAAAAA", config))?.DOI).toBeNull();
		expect((await readCitationRecordsByKeys(config, await readPublicLibraryKeys(config, 10)))[0].DOI).toBeNull();
		await client.query(`UPDATE item SET "DOI" = null WHERE key = 'PUBAAAAA'`);
		// A reused single-key query must see a different hidden tag even when the number of tags stays the same.
		const changed = structuredClone(config);
		changed.content.tags.hidden = ["education"];
		await database.transaction(async tx => {
			expect(await publicKeys(config, tx, ["PUBAAAAA"])).toEqual(["PUBAAAAA"]);
			expect(await publicKeys(changed, tx, ["PUBAAAAA"])).toEqual([]);
			const related = async (tag: string) =>
				(await getPublicItemLinksForKeys(tx, ["PUBAAAAA"], { hiddenTags: [tag] })).get("PUBAAAAA")?.related ?? [];
			expect(await related("Hidden")).toEqual([]);
			expect(await related("education")).toEqual(["HIDDENNN"]);
			expect((await getPublicItemCard(tx, "PUBAAAAA", config))?.DOI).toBe("10.5555/childddd");
			changed.content.tags.hidden = ["_r:doi"];
			expect((await getPublicItemCard(tx, "PUBAAAAA", changed))?.DOI).toBeNull();
		});
		for (const key of ["HIDDENNN", "CHILDDDD", "DELETEDD", "MISSINGG"]) {
			expect(await publicKeys(config, database, [key])).toEqual([]);
			const missing = await read(key);
			expect(missing.status).toBe(404);
			expect((await missing.json()).item).toBeNull();
			expect(await citation(key)).toBeNull();
		}
		await client.query('UPDATE "item" SET "title" = \'Revised title\', "revision" = "revision" + 1 WHERE "key" = \'PUBAAAAA\'');
		expect((await (await read("PUBAAAAA")).json()).item.title).toBe("Revised title");
		expect(await citation("PUBAAAAA")).toContain("Revised title");
		await client.query('UPDATE "item" SET "deleted" = 1 WHERE "key" = \'PUBAAAAA\'');
		expect((await read("PUBAAAAA")).status).toBe(404);
		expect(await publicKeys(config, database, ["PUBAAAAA"])).toEqual([]);
		expect(await citation("PUBAAAAA")).toBeNull();
	});
}, 120_000);

it("reports an unavailable database as a retryable failure instead of a missing publication", async () => {
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	vi.mocked(getDatabaseForConfig).mockRejectedValue(new Error("Database unavailable"));
	const response = await read("PUBAAAAA");
	expect(response.status).toBe(503);
	expect(response.headers.get("cache-control")).toBe("no-store");
	expect((await read("invalid")).status).toBe(400);
	const citationResponse = await readCitation(new NextRequest("https://library.example.org/api/item/PUBAAAAA/citation"), { params: Promise.resolve({ key: "PUBAAAAA" }) });
	expect(citationResponse.status).toBe(503);
	expect(citationResponse.headers.get("cache-control")).toBe("no-store");
});

it("uses current registered identifiers across public records, citations, cards and library exports", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		const config = publicationTestConfig();
		vi.mocked(getDatabaseForConfig).mockResolvedValue(database);
		vi.mocked(getLibraryConfig).mockResolvedValue(config);
		for (const [key, doi] of [["ZENDAAAA", null], ["RESERVAA", null], ["IMPRTAAA", "10.5555/external"]]) {
			await client.query('INSERT INTO "itemIdentity" (key, "sourceConnectionKey", "sourceRecordKey") VALUES ($1, \'native\', $1)', [key]);
			await client.query('INSERT INTO item (key, "sourceConnectionKey", "sourceRecordKey", "itemType", title, "DOI") VALUES ($1, \'native\', $1, \'Report\', $1, $2)', [key, doi]);
		}
		await client.query(`INSERT INTO "publicationTarget" ("itemKey", provider, environment, "identifierPolicy", "requestedBy") VALUES
			('ZENDAAAA', 'zenodo', 'sandbox', 'mint-zenodo', 'qa'),
			('ZENDAAAA', 'zenodo', 'production', 'mint-zenodo', 'qa'),
			('RESERVAA', 'crossref', 'test', null, 'qa')`);
		await client.query(`INSERT INTO "publicationIdentifier" ("itemKey", registrar, environment, role, doi, ownership, lifecycle, "isCurrent", "verifiedAt") VALUES
			('ZENDAAAA', 'zenodo', 'sandbox', 'version', '10.5072/zenodo.700002', 'managed', 'verified', true, now()),
			('ZENDAAAA', 'zenodo', 'sandbox', 'version', '10.5072/zenodo.700000', 'managed', 'verified', false, now()),
			('ZENDAAAA', 'zenodo', 'sandbox', 'concept', '10.5072/zenodo.700001', 'managed', 'verified', true, now()),
			('ZENDAAAA', 'zenodo', 'production', 'version', '10.5281/zenodo.900002', 'managed', 'verified', true, now()),
			('RESERVAA', 'crossref', 'test', 'primary', '10.5555/private-reservation', 'managed', 'reserved', true, null)`);
		const doi = "10.5072/zenodo.700002";
		expect((await (await read("ZENDAAAA")).json()).item.DOI).toBe(doi);
		expect(await citation("ZENDAAAA")).toContain(doi);
		await client.query(`INSERT INTO "publicationSyncState" ("itemKey", provider, environment, "identifierPolicy", "zenodoRecordId", "zenodoParentId") VALUES
			('ZENDAAAA', 'zenodo', 'sandbox', 'mint-zenodo', '700002', '700001'),
			('ZENDAAAA', 'zenodo', 'production', 'mint-zenodo', '900002', '900001')`);
		await database.transaction(async tx => {
			const selected = structuredClone(config);
			for (const [environment, recordId, expected] of [["sandbox", "700002", doi], ["production", "900002", "10.5281/zenodo.900002"]] as const) {
				selected.services.publication.zenodo.environment = environment;
				expect((await getPublicItemCard(tx, "ZENDAAAA", selected))?.DOI).toBe(expected);
				// Alternate single and batch reads on one connection while the provider changes.
				const cards = await getPublicItemCards(tx, ["ZENDAAAA", "RESERVAA"], selected);
				expect(Object.fromEntries(cards.map(card => [card.key, card.DOI]))).toEqual({ ZENDAAAA: expected, RESERVAA: null });
				const [one] = await readCitationRecordsByKeys(selected, ["ZENDAAAA"]);
				const [first] = await readCitationRecordsByKeys(selected, ["ZENDAAAA", "RESERVAA"]);
				expect(one).toEqual(first);
				expect(one.DOI).toBe(expected);
				const ids = await readPublicIdentifiers(tx, [{ key: "ZENDAAAA" }], selected.services.publication);
				expect(ids.get("ZENDAAAA")?.zenodo?.recordId).toBe(recordId);
			}
		});
		const exported = await readCitationRecordsByKeys(config, await readPublicLibraryKeys(config, 10));
		expect(exported.map((record) => [record.key, record.DOI])).toEqual([["IMPRTAAA", "10.5555/external"], ["RESERVAA", null], ["ZENDAAAA", doi]]);
		const reserved = (await (await read("RESERVAA")).json()).item;
		expect(reserved.DOI).toBeNull();
		expect(reserved.publicationIdentifiers).toBeUndefined();
		expect(await citation("RESERVAA")).not.toContain("private-reservation");
		expect(await openAccessRound(database, config)).toEqual({ records: 3, dois: [doi, "10.5555/external"] });
		// Editor activation copies an allocated DOI onto the approved record.
		// Keep its reserved label until the provider confirms registration.
		await client.query('UPDATE item SET "DOI" = \'10.5555/private-reservation\' WHERE key = \'RESERVAA\'');
		const activated = (await (await read("RESERVAA")).json()).item;
		expect(activated.publicationIdentifiers.crossref).toEqual({
			doi: "10.5555/private-reservation", lifecycle: "reserved",
		});
		await client.query('UPDATE item SET deleted = 1 WHERE key = \'ZENDAAAA\'');
		expect((await read("ZENDAAAA")).status).toBe(404);
		expect(await getPublicItemCard(database, "ZENDAAAA", config)).toBeNull();
		expect((await readCitationRecordsByKeys(config, await readPublicLibraryKeys(config, 10))).map((record) => record.key)).toEqual(["IMPRTAAA", "RESERVAA"]);
	});
}, 120_000);

it("indexes whether a record has a readable PDF, stored or linked, even without extracted text", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		const rows = [
			["LINKEDAA", "Report", null, null, null, null],
			["LINKPDFA", "Attachment", "LINKEDAA", "linked_url", "application/pdf", "https://oa.example.org/paper.pdf"],
			["HIDEPUBA", "Report", null, null, null, null],
			["HIDEPDFA", "Attachment", "HIDEPUBA", "linked_url", "application/pdf", "https://oa.example.org/hidden.pdf"],
			["WEBPUBAA", "Report", null, null, null, null],
			["WEBLINKA", "Attachment", "WEBPUBAA", "linked_url", "text/html", "https://oa.example.org/landing"],
		];
		for (const [key, itemType, parentItem, linkMode, contentType, url] of rows) {
			await client.query('INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, \'native\', $1)', [key]);
			await client.query('INSERT INTO "item" ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "deleted", "title", "linkMode", "contentType", "url") VALUES ($1, \'native\', $1, $2, $3, 0, $1, $4, $5, $6)', [key, itemType, parentItem, linkMode, contentType, url]);
		}
		await client.query('INSERT INTO "tag" ("name") VALUES (\'Hidden\')');
		await client.query('INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES (\'HIDEPDFA\', \'Hidden\')');

		const indexed = [];
		for await (const plan of generateFullSearchProjectionPlans(database, config)) indexed.push(...plan.documents);
		expect(indexed.map((document) => [document.key, document.hasPdf])).toEqual([
			["HIDEPUBA", false],
			["LINKEDAA", true],
			["WEBPUBAA", false],
		]);

		// A covered stored file takes precedence over the linked PDF, in key order.
		for (const key of ["FILEZZZZ", "FILEAAAA"]) {
			await client.query(`INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, 'native', $1)`, [key]);
			await client.query(`INSERT INTO item (key, "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", deleted,
				"linkMode", "contentType", "PDFCoverPageImage", "PDFCoverPageWidth", "PDFCoverPageHeight")
				VALUES ($1, 'native', $1, 'Attachment', 'LINKEDAA', 0, 'imported_file', 'application/pdf', $2, 600, 800)`,
				[key, `https://files.example.org/${key}.png`]);
		}
		const cover = await getPublicItemCard(database, "LINKEDAA", config);
		expect(cover).toMatchObject({ PDFCoverPageImage: "https://files.example.org/FILEAAAA.png", PDFCoverPageWidth: 600, PDFCoverPageHeight: 800 });
		expect(cover).not.toHaveProperty("pdf");
		await client.query(`INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('FILEAAAA', 'Hidden')`);
		await database.transaction(async tx => {
			const selected = structuredClone(config);
			for (const [tag, key] of [["hidden", "FILEZZZZ"], ["other", "FILEAAAA"]]) {
				selected.content.tags.hidden = [tag];
				const image = `https://files.example.org/${key}.png`;
				expect((await getPublicItemCard(tx, "LINKEDAA", selected))?.PDFCoverPageImage).toBe(image);
				expect(await getPublicItemCovers(tx, ["LINKEDAA"], selected)).toEqual({ LINKEDAA: image });
			}
		});
		await client.query(`UPDATE item SET "fileAccess" = '{"mode":"private"}' WHERE key = 'LINKEDAA'`);
		expect((await getPublicItemCard(database, "LINKEDAA", config))?.PDFCoverPageImage).toBeNull();
		expect(await getPublicItemCovers(database, ["LINKEDAA"], config)).toEqual({});
		expect((await getPublicItemCards(database, ["LINKEDAA"], config, "pdf"))[0]?.pdf?.key).toBe("LINKPDFA");
		await client.query(`UPDATE item SET "fileAccess" = '{"mode":"embargo","until":"2020-01-01"}' WHERE key = 'LINKEDAA'`);
		expect((await getPublicItemCard(database, "LINKEDAA", config))?.PDFCoverPageImage).toBe("https://files.example.org/FILEZZZZ.png");
		await client.query(`UPDATE item SET "linkMode" = 'linked_url', url = 'https://files.example.org/supplement.pdf' WHERE key = 'FILEZZZZ'`);
		await client.query(`INSERT INTO tag (name) VALUES ('_r:supplement')`);
		await client.query(`INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('FILEZZZZ', '_r:supplement')`);
		expect(await getPublicItemCovers(database, ["LINKEDAA"], config)).toEqual({});
		expect((await getPublicItemCard(database, "LINKEDAA", config))?.PDFCoverPageImage).toBeNull();
		await screenOut(client, "LINKEDAA");
		const visibleFiles = structuredClone(config);
		visibleFiles.content.tags.hidden = [];
		expect(await getPublicItemCovers(database, ["LINKEDAA"], visibleFiles)).toEqual({});
		expect(await getPublicItemCard(database, "LINKEDAA", visibleFiles)).toBeNull();
	});
}, 120_000);

it("indexes the higher of the library's citation count and OpenAlex's, which the citation sorts order by", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		for (const key of ["LIBCITED", "ALXCITED", "UNCITED2", "CITINGAA", "CITINGBB", "HIDCITES"]) {
			await client.query('INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, \'native\', $1)', [key]);
			await client.query('INSERT INTO "item" ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", "deleted", "title") VALUES ($1, \'native\', $1, \'Report\', 0, $1)', [key]);
		}
		// Two citing records in the library, and one a hidden tag keeps from readers.
		for (const [fromKey, toKey] of [["CITINGAA", "LIBCITED"], ["CITINGBB", "LIBCITED"], ["HIDCITES", "LIBCITED"], ["CITINGAA", "ALXCITED"]]) {
			await client.query('INSERT INTO "itemLink" ("fromKey", "toKey", "kind", "origin") VALUES ($1, $2, \'cites\', \'manual\')', [fromKey, toKey]);
		}
		await client.query('INSERT INTO "tag" ("name") VALUES (\'hidden\')');
		await client.query('INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES (\'HIDCITES\', \'hidden\')');
		await client.query('INSERT INTO "sourceConnection" ("key", "provider", "scopeKind", "config", "displayName") VALUES (\'openalex-test\', \'openalex\', \'query\', \'{"query":"education"}\'::jsonb, \'OpenAlex test\')');
		for (const [key, citedByCount] of [["LIBCITED", 1], ["ALXCITED", 40]] as const) {
			await client.query('INSERT INTO "itemSourceLink" ("itemKey", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, \'openalex-test\', $1)', [key]);
			await client.query('INSERT INTO "itemCitationMetric" ("itemKey", "sourceConnectionKey", "citedByCount", "observedAt") VALUES ($1, \'openalex-test\', $2, now())', [key, citedByCount]);
		}

		const indexed = [];
		for await (const plan of generateFullSearchProjectionPlans(database, config)) indexed.push(...plan.documents);
		// A batch containing both ends must report the link in both directions.
		const links = new Map(indexed.map(document => [document.key, document.links]));
		expect(links.get("LIBCITED")).toMatchObject({ citedBy: ["CITINGAA", "CITINGBB"] });
		expect(links.get("CITINGBB")).toMatchObject({ cites: ["LIBCITED"] });
		expect(Object.fromEntries(indexed.map((document) => [document.key, document.citationCount]))).toMatchObject({
			LIBCITED: 2,
			ALXCITED: 40,
			UNCITED2: 0,
		});
	});
}, 120_000);
