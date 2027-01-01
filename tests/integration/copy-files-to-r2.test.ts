import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { fetch as transport, Response as WebResponse } from "undici";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("undici", async (importOriginal) => ({
	...(await importOriginal<typeof import("undici")>()),
	fetch: vi.fn(),
}));

import { itemFilePublication, sourceConnection } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { copyFilesToR2 } from "@/lib/admin/copy-files-to-r2";
import { createFileStorage } from "@/lib/admin/library-file-storage";
import type { SourceItemUpsert } from "@/lib/source-ingestion/batch-schema";
import { createOpenAlexAttachmentProcessor } from "@/lib/source-ingestion/openalex/attachment-processor";
import { mapOpenAlexWork } from "@/lib/source-ingestion/openalex/mapper";
import { writeSourceIngestionBatch } from "@/lib/source-ingestion/transactional-writer";
import { createPdf } from "../helpers/file-storage";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";
import { ObjectStorageFake } from "../helpers/object-storage";

const inSupabase = { url: "https://supabase.example.org", serviceRoleKey: "service-role-key", privateBucket: "el-private-1a", publicBucket: "el-public-1a", maxPdfBytes: 1_000_000 };
const inR2 = { ...inSupabase, r2: { endpoint: "https://r2.example.org", accessKeyId: "id", secretAccessKey: "secret", publicBucket: "files", privateBucket: "private", publicUrl: "https://files.example.org" } };

/** A page of 300 words, and under it the line a site stamps on each download. */
async function createPaper(stamp: string) {
	const document = await PDFDocument.create();
	const font = await document.embedFont(StandardFonts.Helvetica);
	const page = document.addPage([612, 792]);
	for (let line = 0; line < 30; line += 1) page.drawText(Array.from({ length: 10 }, (_, word) => `term${line}x${word}`).join(" "), { x: 40, y: 740 - line * 20, size: 9, font });
	page.drawText(stamp, { x: 40, y: 40, size: 9, font });
	return new Uint8Array(await document.save());
}

afterEach(() => vi.unstubAllGlobals());

it("copies a library's files without paying for those the web still has, and the rest only when told to", async () => {
	await withIsolatedPublicationDatabase(async (database) => {
		const stores = new ObjectStorageFake({ r2: "r2.example.org", supabase: "supabase.example.org" });
		vi.stubGlobal("fetch", stores.fetch);
		const web = new Map<string, Uint8Array>();
		vi.mocked(transport).mockImplementation(async (input) => {
			const bytes = web.get(new URL(String(input)).pathname);
			return bytes ? new WebResponse(bytes, { headers: { "content-type": "application/pdf" } }) : new WebResponse(null, { status: 404 });
		});

		// Three papers, imported while the library kept its files in Supabase.
		await database.insert(sourceConnection).values({ key: "openalex-copy", provider: "openalex", scopeKind: "query", config: { downloadPdfs: true } });
		const importer = createOpenAlexAttachmentProcessor({ database, storage: createFileStorage(inSupabase), maxPdfBytes: 1_000_000 });
		const items: SourceItemUpsert[] = [];
		for (const name of ["same", "changed", "withdrawn"]) {
			web.set(`/${name}.pdf`, await createPdf(name));
			const [parent, attachment] = mapOpenAlexWork({ id: `https://openalex.org/W${100 + items.length}`, title: name, type: "article", updated_date: "2026-09-30T00:00:00Z", best_oa_location: { is_oa: true, pdf_url: `https://93.184.216.34/${name}.pdf`, version: "publishedVersion" } }).items;
			items.push(parent!, await importer(attachment!, "openalex-copy"));
		}
		await writeSourceIngestionBatch(database, { sourceConnectionKey: "openalex-copy", expectedCursor: {}, nextCursor: {}, mappingProfileVersion: "test", fetchedAt: new Date(), items });
		await importer.flushCleanup("openalex-copy");
		stores.put("supabase", "el-private-1a/withdrawn/draft.pdf", "a draft");

		web.set("/changed.pdf", await createPdf("a newer version"));
		const files = await database.select({ pdf: itemFilePublication.objectPath, cover: itemFilePublication.coverObjectPath }).from(itemFilePublication);
		const withdrawn = files.find(({ pdf }) => pdf.includes("/W104:pdf/"))!;
		for (const path of [withdrawn.pdf, withdrawn.cover!]) stores.supabase.delete(`el-public-1a/${path}`);
		stores.supabaseDownloads = 0;

		const copy = (fromSupabase: "nothing" | "uploads" | "everything") => copyFilesToR2(database, inR2, { fromSupabase, credentials: async () => "zotero-key", lanes: 2, onProgress: () => {} });
		const first = await copy("nothing");
		expect(stores.supabaseDownloads).toBe(0);
		expect(first).toMatchObject({ "from the web": { pdfs: 1 }, "made from its PDF": { covers: 1 }, "left in Supabase": { pdfs: 1, covers: 1, drafts: 1 }, "removed meanwhile": { pdfs: 1, covers: 1 } });

		// The draft came from nowhere else; the changed paper was imported.
		expect(await copy("uploads")).toMatchObject({ "from Supabase": { pdfs: 0, drafts: 1 }, "left in Supabase": { pdfs: 1 } });
		expect(stores.supabaseDownloads).toBe(1);

		await copy("everything");
		// Only the changed paper's PDF and the draft had to come from Supabase; its cover was made from that PDF.
		expect(stores.supabaseDownloads).toBe(2);
		const moved = (store: Map<string, { bytes: Uint8Array }>, prefix: string) => [...store].filter(([file]) => file.startsWith(prefix) && file.endsWith(".pdf")).map(([file, { bytes }]) => [file.slice(prefix.length), Buffer.from(bytes).toString("base64")]).sort();
		expect(moved(stores.r2, "files/")).toEqual(moved(stores.supabase, "").filter(([file]) => file!.startsWith("el-public-1a/")));
		expect([...stores.r2.keys()].filter((file) => file.endsWith("cover.jpg"))).toHaveLength(2);
		expect([...stores.r2.keys()].some((file) => file.includes("/W104:pdf/"))).toBe(false);
		expect(stores.r2.has("private/el-private-1a/withdrawn/draft.pdf")).toBe(true);

		expect(await copy("everything")).toMatchObject({ "already there": { pdfs: 2, covers: 2, drafts: 1 } });
	});
}, 120_000);

it("takes a PDF from Zotero, and a site's freshly stamped copy of the same paper, and describes the file it took", async () => {
	await withIsolatedPublicationDatabase(async (database) => {
		const stores = new ObjectStorageFake({ r2: "r2.example.org", supabase: "supabase.example.org" });
		const inZotero = await createPdf("zotero");
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
			String(input) === "https://api.zotero.org/groups/42/items/ABCD2345/file" && new Headers(init?.headers).get("zotero-api-key") === "zotero-key" ? new Response(inZotero) : stores.fetch(input, init),
		);
		const web = new Map([["/stamped.pdf", await createPaper("Downloaded on 1 October 2026")], ["/zotero.pdf", inZotero]]);
		vi.mocked(transport).mockImplementation(async (input) => {
			const bytes = web.get(new URL(String(input)).pathname);
			return bytes ? new WebResponse(bytes, { headers: { "content-type": "application/pdf" } }) : new WebResponse(null, { status: 404 });
		});

		await database.insert(sourceConnection).values({ key: "openalex-copy", provider: "openalex", scopeKind: "query", config: { downloadPdfs: true } });
		const importer = createOpenAlexAttachmentProcessor({ database, storage: createFileStorage(inSupabase), maxPdfBytes: 1_000_000 });
		const items: SourceItemUpsert[] = [];
		for (const name of ["stamped", "zotero"]) {
			const [parent, attachment] = mapOpenAlexWork({ id: `https://openalex.org/W${100 + items.length}`, title: name, type: "article", updated_date: "2026-09-30T00:00:00Z", best_oa_location: { is_oa: true, pdf_url: `https://93.184.216.34/${name}.pdf`, version: "publishedVersion" } }).items;
			items.push(parent!, await importer(attachment!, "openalex-copy"));
		}
		await writeSourceIngestionBatch(database, { sourceConnectionKey: "openalex-copy", expectedCursor: {}, nextCursor: {}, mappingProfileVersion: "test", fetchedAt: new Date(), items });
		await importer.flushCleanup("openalex-copy");

		// The second paper's file as an import from Zotero stores it.
		await database.insert(sourceConnection).values({ key: "zotero-copy", provider: "zotero", scopeKind: "group", externalScopeKey: "42", config: { apiBaseUrl: "https://api.zotero.org", downloadPdfs: true } });
		const [fromZotero] = (await database.select().from(itemFilePublication)).filter(({ objectPath }) => objectPath.includes("/W102:pdf/"));
		const objectPath = "sources/zotero/zotero-copy/ABCD2345/0123456789abcdef0123456789abcdef/document.pdf";
		stores.supabase.set(`el-public-1a/${objectPath}`, stores.supabase.get(`el-public-1a/${fromZotero!.objectPath}`)!);
		// An early import saved its cover as a PNG.
		const coverObjectPath = objectPath.replace("document.pdf", "cover.png");
		stores.put("supabase", `el-public-1a/${coverObjectPath}`, "a PNG", "image/png");
		await database.update(itemFilePublication).set({ objectPath, coverObjectPath, sourceConnectionKey: "zotero-copy" }).where(eq(itemFilePublication.itemKey, fromZotero!.itemKey));
		web.delete("/zotero.pdf");

		const stampedToday = await createPaper("Downloaded on 1 January 2027");
		web.set("/stamped.pdf", stampedToday);
		stores.supabaseDownloads = 0;
		const copy = () => copyFilesToR2(database, inR2, { fromSupabase: "nothing", credentials: async () => "zotero-key", lanes: 2, onProgress: () => {} });
		const before = await database.select().from(itemFilePublication);
		expect(await copy()).toMatchObject({ "from Zotero": { pdfs: 1 }, "from the web": { pdfs: 1 }, "made from its PDF": { covers: 2 } });
		expect(stores.supabaseDownloads).toBe(0);
		expect(stores.r2.get(`files/el-public-1a/${coverObjectPath}`)?.contentType).toBe("image/jpeg");

		const hash = (kind: string, bytes: Uint8Array) => createHash(kind).update(bytes).digest("hex");
		async function expectDescribed() {
			const records = await database.select({ path: itemFilePublication.objectPath, sha256: itemFilePublication.sha256, md5: itemFilePublication.md5, itemMd5: item.md5, size: itemFilePublication.sizeBytes }).from(itemFilePublication).innerJoin(item, eq(item.key, itemFilePublication.itemKey));
			for (const { path, ...described } of records) {
				const { bytes } = stores.r2.get(`files/el-public-1a/${path}`)!;
				expect(described).toEqual({ sha256: hash("sha256", bytes), md5: hash("md5", bytes), itemMd5: hash("md5", bytes), size: bytes.byteLength });
			}
			return records;
		}
		const records = await expectDescribed();
		expect(Buffer.from(stores.r2.get(`files/el-public-1a/${records.find(({ path }) => path.includes("/W100:pdf/"))!.path}`)!.bytes)).toEqual(Buffer.from(stampedToday));

		// A run stopped between the copy and its record leaves the record describing the earlier file.
		for (const { itemKey, sha256, md5, sizeBytes } of before) {
			await database.update(itemFilePublication).set({ sha256, md5, sizeBytes }).where(eq(itemFilePublication.itemKey, itemKey));
			await database.update(item).set({ md5 }).where(eq(item.key, itemKey));
		}
		expect(await copy()).toMatchObject({ "already there": { pdfs: 2, covers: 2 } });
		await expectDescribed();
	});
}, 120_000);
