import { fetch as transport, Response as WebResponse } from "undici";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("undici", async (importOriginal) => ({
	...(await importOriginal<typeof import("undici")>()),
	fetch: vi.fn(),
}));

import { itemFilePublication, sourceConnection } from "@/db/schema/source";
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

		const copy = (fromSupabase: boolean) => copyFilesToR2(database, inR2, { fromSupabase, lanes: 2, onProgress: () => {} });
		const first = await copy(false);
		expect(stores.supabaseDownloads).toBe(0);
		expect(first).toMatchObject({ "from the web": { pdfs: 1 }, "made from its PDF": { covers: 1 }, "left in Supabase": { pdfs: 1, covers: 1, drafts: 1 }, "removed meanwhile": { pdfs: 1, covers: 1 } });

		await copy(true);
		// Only the changed paper's PDF and the draft had to come from Supabase; its cover was made from that PDF.
		expect(stores.supabaseDownloads).toBe(2);
		const moved = (store: Map<string, { bytes: Uint8Array }>, prefix: string) => [...store].filter(([file]) => file.startsWith(prefix) && file.endsWith(".pdf")).map(([file, { bytes }]) => [file.slice(prefix.length), Buffer.from(bytes).toString("base64")]).sort();
		expect(moved(stores.r2, "files/")).toEqual(moved(stores.supabase, "").filter(([file]) => file!.startsWith("el-public-1a/")));
		expect([...stores.r2.keys()].filter((file) => file.endsWith("cover.jpg"))).toHaveLength(2);
		expect([...stores.r2.keys()].some((file) => file.includes("/W104:pdf/"))).toBe(false);
		expect(stores.r2.has("private/el-private-1a/withdrawn/draft.pdf")).toBe(true);

		expect(await copy(true)).toMatchObject({ "already there": { pdfs: 2, covers: 2, drafts: 1 } });
	});
}, 120_000);
