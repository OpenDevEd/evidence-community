import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFileStorage } from "@/lib/admin/r2-file-storage";
import { ObjectStorageFake } from "../helpers/object-storage";

const PDF = "sources/openalex/W1:pdf/a b/document.pdf";
const fake = { current: new ObjectStorageFake("r2.example.org") };

const storage = () =>
	createFileStorage({
		privateBucket: "el-private-1a",
		publicBucket: "el-public-1a",
		maxPdfBytes: 1_024,
		r2: { endpoint: "https://r2.example.org", accessKeyId: "id", secretAccessKey: "secret", publicBucket: "files", privateBucket: "private", publicUrl: "https://files.example.org" },
	});

const read = async (bytes: Promise<Uint8Array>) => new TextDecoder().decode(await bytes);

beforeEach(() => {
	fake.current = new ObjectStorageFake("r2.example.org");
	vi.stubGlobal("fetch", fake.current.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("a library's files in R2", () => {
	it("reads and writes the library's own folders, and says when a file is missing there", async () => {
		await expect(storage().downloadPublic(PDF)).rejects.toMatchObject({ missing: true });
		await storage().uploadPublic(PDF, new TextEncoder().encode("published"), "application/pdf");
		await storage().uploadPrivate("withdrawn/a.pdf", new TextEncoder().encode("withdrawn"), "application/pdf");
		expect([...fake.current.files.keys()]).toEqual([`files/el-public-1a/${PDF}`, "private/el-private-1a/withdrawn/a.pdf"]);
		expect(await read(storage().downloadPublic(PDF))).toBe("published");
		expect(await read(storage().downloadPrivate("withdrawn/a.pdf"))).toBe("withdrawn");
	});

	it("removes only the files it is told to", async () => {
		for (const file of [`files/el-public-1a/${PDF}`, "files/el-public-1a/kept.pdf", `files/el-public-2b/${PDF}`]) fake.current.put(file, "a file");
		await storage().removePublic([PDF]);
		expect([...fake.current.files.keys()]).toEqual(["files/el-public-1a/kept.pdf", `files/el-public-2b/${PDF}`]);
	});

	it("knows its own files by their address, and refuses a path out of the library's folder", async () => {
		const files = storage();
		expect(files.publicPath(files.publicUrl(PDF))).toBe(PDF);
		expect(files.publicPath("https://files.example.org/el-public-2b/other.pdf")).toBeNull();
		await expect(files.downloadPublic("../el-public-2b/other.pdf")).rejects.toThrow();
	});
});

describe("a write R2 doesn't take", () => {
	// The wait before another try, passed over.
	beforeEach(() => vi.stubGlobal("setTimeout", (run: () => void) => setImmediate(run)));

	const upload = () => storage().uploadPublic("a.pdf", new Uint8Array([1]), "application/pdf");

	function answers(...statuses: number[]) {
		const fetch = vi.fn(async () => {
			const status = statuses.shift() ?? 200;
			return status === 200 ? new Response(null) : new Response("<Error><Code>InternalError</Code></Error>", { status });
		});
		vi.stubGlobal("fetch", fetch);
		return fetch;
	}

	it("is tried again when R2 fails for a moment", async () => {
		const fetch = answers(502, 429);
		await expect(upload()).resolves.toBeUndefined();
		expect(fetch).toHaveBeenCalledTimes(3);
	});

	it("fails at once on a refusal, and says what R2 answered", async () => {
		const fetch = answers(400);
		await expect(upload()).rejects.toThrow(/HTTP 400: InternalError/u);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("says why it got no response", async () => {
		const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
		vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed", { cause: reset }); }));
		await expect(upload()).rejects.toThrow(/no response: .*fetch failed <- read ECONNRESET \[ECONNRESET\]/u);
	});

	it("is given up after three tries", async () => {
		const fetch = answers(503, 503, 503, 503);
		await expect(upload()).rejects.toThrow(/HTTP 503/u);
		expect(fetch).toHaveBeenCalledTimes(3);
	});
});
