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

describe("a library's files while they move from Supabase to R2", () => {
	it("has Supabase send a published file once, and keeps it in the library's own folder", async () => {
		fake.current.put("supabase", `el-public-1a/${PDF}`, "old file");
		expect(await read(storage().downloadPublic(PDF))).toBe("old file");
		expect(await read(storage().downloadPublic(PDF))).toBe("old file");
		expect(fake.current.supabaseDownloads).toBe(1);
		expect([...fake.current.r2.keys()]).toEqual([`files/el-public-1a/${PDF}`]);
	});

	it("keeps a removed file out of public view, wherever it was held", async () => {
		fake.current.put("supabase", `el-public-1a/${PDF}`, "withdrawn");
		await storage().downloadPublic(PDF);
		await storage().removePublic([PDF]);
		await expect(storage().downloadPublic(PDF)).rejects.toMatchObject({ missing: true });
		expect(fake.current.r2.size + fake.current.supabase.size).toBe(0);
	});

	it("does not bring back a file removed while a reader's copy was being made", async () => {
		fake.current.put("supabase", `el-public-1a/${PDF}`, "withdrawn");
		// The removal's Supabase half lands, and its R2 half has already passed, when the reader's copy arrives.
		fake.current.afterR2Write = async () => void fake.current.supabase.clear();
		await expect(storage().downloadPublic(PDF)).rejects.toMatchObject({ missing: true });
		expect(fake.current.r2.size).toBe(0);
	});

	it("leaves a newer file in place when an older copy arrives late", async () => {
		fake.current.put("supabase", `el-public-1a/${PDF}`, "old file");
		const supabaseAnswers = fake.current.fetch;
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const answer = await supabaseAnswers(input, init);
			if (new Request(input, init).url.includes("supabase.example.org")) fake.current.put("r2", `files/el-public-1a/${PDF}`, "new file");
			return answer;
		});
		await storage().downloadPublic(PDF);
		vi.stubGlobal("fetch", supabaseAnswers);
		expect(await read(storage().downloadPublic(PDF))).toBe("new file");
	});

	it("reads an unpublished file from Supabase without putting it in R2's public files", async () => {
		fake.current.put("supabase", "el-private-1a/draft.pdf", "draft");
		expect(await read(storage().downloadPrivate("draft.pdf"))).toBe("draft");
		expect(fake.current.r2.size).toBe(0);
	});

	it("knows its own files by either address, and refuses a path out of the library's folder", async () => {
		const files = storage();
		expect(files.publicPath(files.publicUrl(PDF))).toBe(PDF);
		expect(files.publicPath(`https://supabase.example.org/storage/v1/object/public/el-public-1a/${encodeURI(PDF)}`)).toBe(PDF);
		expect(files.publicPath("https://files.example.org/el-public-2b/other.pdf")).toBeNull();
		await expect(files.downloadPublic("../el-public-2b/other.pdf")).rejects.toThrow();
	});

	it("refuses an upload larger than the library takes", async () => {
		fake.current.put("r2", "private/el-private-1a/draft.pdf", "x".repeat(2_000));
		await expect(storage().downloadPrivate("draft.pdf")).rejects.toThrow(/larger/u);
	});
});
