import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFileStorage } from "@/lib/admin/library-file-storage";
import { ObjectStorageFake } from "../helpers/object-storage";

const PDF = "sources/openalex/W1:pdf/a b/document.pdf";
const fake = { current: new ObjectStorageFake({ r2: "r2.example.org", supabase: "supabase.example.org" }) };

const storage = () =>
	createFileStorage({
		url: "https://supabase.example.org",
		serviceRoleKey: "service-role-key",
		privateBucket: "el-private-1a",
		publicBucket: "el-public-1a",
		maxPdfBytes: 1_024,
		r2: { endpoint: "https://r2.example.org", accessKeyId: "id", secretAccessKey: "secret", publicBucket: "files", privateBucket: "private", publicUrl: "https://files.example.org" },
	});

const read = async (bytes: Promise<Uint8Array>) => new TextDecoder().decode(await bytes);

beforeEach(() => {
	fake.current = new ObjectStorageFake({ r2: "r2.example.org", supabase: "supabase.example.org" });
	vi.stubGlobal("fetch", fake.current.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("a library's files in R2, with their old copies still in Supabase", () => {
	it("reads and writes R2 alone, in the library's own folder, and says when a file is missing there", async () => {
		fake.current.put("supabase", `el-public-1a/${PDF}`, "the old copy");
		await expect(storage().downloadPublic(PDF)).rejects.toMatchObject({ missing: true });
		await storage().uploadPublic(PDF, new TextEncoder().encode("published"), "application/pdf");
		await storage().uploadPrivate("withdrawn/a.pdf", new TextEncoder().encode("withdrawn"), "application/pdf");
		expect([...fake.current.r2.keys()]).toEqual([`files/el-public-1a/${PDF}`, "private/el-private-1a/withdrawn/a.pdf"]);
		expect([...fake.current.supabase.keys()]).toEqual([`el-public-1a/${PDF}`]);
		expect(await read(storage().downloadPublic(PDF))).toBe("published");
		expect(await read(storage().downloadPrivate("withdrawn/a.pdf"))).toBe("withdrawn");
		expect(fake.current.supabaseDownloads).toBe(0);
	});

	it("takes a removed file out of both", async () => {
		fake.current.put("supabase", `el-public-1a/${PDF}`, "withdrawn");
		fake.current.put("r2", `files/el-public-1a/${PDF}`, "withdrawn");
		await storage().removePublic([PDF]);
		expect(fake.current.r2.size + fake.current.supabase.size).toBe(0);
	});

	it("still takes a file out of R2 when Supabase fails, and says the removal failed", async () => {
		fake.current.put("r2", `files/el-public-1a/${PDF}`, "withdrawn");
		const answer = fake.current.fetch;
		vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => (new Request(input, init).url.includes("supabase") ? Promise.resolve(Response.json({ message: "refused" }, { status: 403 })) : answer(input, init)));
		await expect(storage().removePublic([PDF])).rejects.toThrow(/403/u);
		expect(fake.current.r2.size).toBe(0);
	});

	it("knows its own files by either address, and refuses a path out of the library's folder", async () => {
		const files = storage();
		expect(files.publicPath(files.publicUrl(PDF))).toBe(PDF);
		expect(files.publicPath(`https://supabase.example.org/storage/v1/object/public/el-public-1a/${encodeURI(PDF)}`)).toBe(PDF);
		expect(files.publicPath("https://files.example.org/el-public-2b/other.pdf")).toBeNull();
		await expect(files.downloadPublic("../el-public-2b/other.pdf")).rejects.toThrow();
	});
});
