import { createHash } from "node:crypto";

import { isPdf } from "@opendeved/paper-pdf";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import type { Database } from "@/db/database-schema";
import { itemFilePublication, sourceSnapshot } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { originalPdfUrl } from "@/lib/source-ingestion/openalex/attachment-processor";
import { downloadPaperPdf } from "@/lib/source-ingestion/openalex/pdf-download";
import type { SourceCredentialResolver } from "@/lib/source-ingestion/credentials";
import { createZoteroConnectionClient, loadZoteroSourceConnection } from "@/lib/source-ingestion/zotero/connection";
import { withoutPdfPageMarks } from "@/lib/pdf-text";
import { fetchPublicFile } from "@/lib/public-fetch";
import { createSupabaseFileStorage, fileContentType } from "./file-storage";
import { pdfCoverInWorkers, processPdfInWorkers } from "./pdf-pool";
import { r2Folders } from "./r2-file-storage";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];
const BATCH = 1_000;

/** Where a copied file's bytes came from, or why it has none in R2 yet. */
type Outcome = "already there" | "from the web" | "from Zotero" | "from OpenAlex" | "made from its PDF" | "from Supabase" | "left in Supabase" | "removed meanwhile" | "failed";

type Kind = "pdfs" | "covers" | "drafts";
/** `contentType` is given where the path's ending doesn't say it. */
type Found = { bytes: Uint8Array; outcome: Outcome; contentType?: string };

type CopyOptions = {
	/**
	 * What Supabase, which charges for it, may send of the files found nowhere else: nothing, the files that came from
	 * nowhere else (uploads, drafts and withdrawn files), or all of them. The rest are only counted.
	 */
	fromSupabase: "nothing" | "uploads" | "everything";
	/** Takes what the web no longer sends from OpenAlex's own copies, out of the day's allowance. */
	openAlex?: OpenAlexAllowance | undefined;
	/** Searches everywhere an import does, the Internet Archive and Openscholar's stored copies included, at their steady pace. */
	fullSearch?: { stored: (paper: { openalexId?: string | undefined; url: string }) => Promise<string | null> } | undefined;
	/** The keys that read the library's Zotero groups. */
	credentials: SourceCredentialResolver;
	lanes: number;
	onProgress: (tally: CopyTally) => void;
};

/** How many files ended each way, and the size of the PDFs among them (a cover's isn't recorded). */
type CopyTally = Partial<Record<Outcome, { pdfs: number; pdfBytes: number; covers: number; drafts: number }>>;

/** What OpenAlex takes off the day's allowance for a PDF. */
const OPENALEX_PDF_USD = 0.01;
/** How many PDFs are taken before the allowance is read again: Openscholar and the other libraries spend it too. */
const ALLOWANCE_STEP = 50;
const allowanceSchema = z.object({ rate_limit: z.object({ daily_remaining_usd: z.number(), resets_at: z.string() }) });

/** The day's spending at OpenAlex. `reserveUsd` of it is always left for searches and imports, which use the same key. */
type OpenAlexAllowance = { apiKey: string; reserveUsd: number };

/** Downloads OpenAlex's own copies of works, a few at a time, for as long as the day's allowance lasts. */
function openAlexCopies({ apiKey, reserveUsd }: OpenAlexAllowance, maxBytes: number) {
	let left = 0;
	let closedUntil = 0;
	let reading: Promise<void> | null = null;
	let active = 0;
	const waiting: (() => void)[] = [];

	async function readAllowance() {
		const response = await fetch(`https://api.openalex.org/rate-limit?api_key=${encodeURIComponent(apiKey)}`);
		const { daily_remaining_usd, resets_at } = allowanceSchema.parse(await response.json()).rate_limit;
		left = Math.min(ALLOWANCE_STEP, Math.floor((daily_remaining_usd - reserveUsd) / OPENALEX_PDF_USD));
		if (left <= 0) closedUntil = Date.parse(resets_at);
	}
	async function allowed() {
		while (left <= 0) {
			if (Date.now() < closedUntil) return false;
			await (reading ??= readAllowance().finally(() => (reading = null)));
		}
		left -= 1;
		return true;
	}

	return async (work: string) => {
		// OpenAlex answers 50 requests a second for the whole key.
		while (active >= 5) await new Promise<void>((resolve) => waiting.push(resolve));
		active += 1;
		try {
			if (!(await allowed())) return null;
			const { data } = await fetchPublicFile(new URL(`https://content.openalex.org/works/${work}.pdf?api_key=${encodeURIComponent(apiKey)}`), { accept: "application/pdf", timeoutMs: 120_000, idleTimeoutMs: 30_000, maxBytes });
			return isPdf(data) ? data : null;
		} catch {
			// Its address carries the key, so the error is not repeated anywhere.
			return null;
		} finally {
			active -= 1;
			waiting.shift()?.();
		}
	};
}

const words = (text: string) => withoutPdfPageMarks(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether two readings of a PDF are of the same version. Many sites stamp each download with its date or reader, so
 * their file never has the same bytes twice; a revised paper differs in far more of its words than that.
 */
function sameReading(saved: string | null, read: string) {
	const [before, after] = [words(saved ?? ""), words(read)];
	if (before.length < 200) return false;
	const counts = new Map<string, number>();
	for (const word of before) counts.set(word, (counts.get(word) ?? 0) + 1);
	let shared = 0;
	for (const word of after) {
		const left = counts.get(word) ?? 0;
		if (!left) continue;
		counts.set(word, left - 1);
		shared += 1;
	}
	return shared / Math.max(before.length, after.length) >= 0.98;
}

type Publication = Awaited<ReturnType<typeof publicationsAfter>>[number];

function publicationsAfter(database: Database, key: string) {
	return database
		.select({
			key: itemFilePublication.itemKey,
			connection: itemFilePublication.sourceConnectionKey,
			pdf: itemFilePublication.objectPath,
			cover: itemFilePublication.coverObjectPath,
			sha256: itemFilePublication.sha256,
			md5: itemFilePublication.md5,
			itemMd5: item.md5,
			sizeBytes: itemFilePublication.sizeBytes,
			coverWidth: item.PDFCoverPageWidth,
			coverHeight: item.PDFCoverPageHeight,
			source: sourceSnapshot.payload,
		})
		.from(itemFilePublication)
		.innerJoin(item, eq(item.key, itemFilePublication.itemKey))
		.leftJoin(sourceSnapshot, and(eq(sourceSnapshot.itemKey, itemFilePublication.itemKey), eq(sourceSnapshot.sourceConnectionKey, itemFilePublication.sourceConnectionKey)))
		.where(gt(itemFilePublication.itemKey, key))
		.orderBy(asc(itemFilePublication.itemKey))
		.limit(BATCH);
}

async function* publications(database: Database) {
	for (let rows = await publicationsAfter(database, ""); rows.length; rows = await publicationsAfter(database, rows.at(-1)!.key)) yield* rows;
}

async function* eachOf<T>(values: readonly T[]) {
	yield* values;
}

/**
 * Copies to R2 the files a library stored before it. Supabase charges for what it sends and the places the files came
 * from don't, so a PDF is fetched again from Zotero or the web, and a cover is made again from its PDF. A PDF whose
 * bytes differ is used when it reads the same, and the record then describes the new file. `fromSupabase` says which of
 * the rest Supabase sends.
 *
 * Safe to run again, and beside readers, editors and imports: a file R2 holds is left alone, and a copy is kept only
 * while Supabase still holds the file, which a removal takes out of Supabase first (`removeFromBoth`).
 */
export async function copyFilesToR2(database: Database, configuration: StorageConfiguration, options: CopyOptions) {
	if (!configuration.r2) throw new Error("This library's configuration has no R2 storage");
	const supabase = createSupabaseFileStorage(configuration);
	const r2 = r2Folders(configuration.r2, configuration);
	const searched = new Map<string, unknown>();
	const memory = { get: async (key: string) => searched.get(key), set: async (key: string, value: unknown) => void searched.set(key, value) };
	const tally: CopyTally = {};

	function count(outcome: Outcome, kind: Kind, bytes: number) {
		const entry = (tally[outcome] ??= { pdfs: 0, pdfBytes: 0, covers: 0, drafts: 0 });
		entry[kind] += 1;
		entry.pdfBytes += bytes;
	}

	async function copy(bucket: "private" | "public", path: string, { bytes, contentType = fileContentType(path) }: Found) {
		const folder = bucket === "public" ? r2.published : r2.unpublished;
		if (!(await supabase.holds(bucket, path))) return false;
		await folder.put("copy", path, bytes, contentType, bucket === "public" ? 60 : 3600);
		let kept = false;
		try {
			kept = await supabase.holds(bucket, path);
		} finally {
			if (!kept) await folder.remove("copy removal", [path]);
		}
		return kept;
	}

	const zoteroClients = new Map<string, ReturnType<typeof openZotero>>();
	async function openZotero(connection: string) {
		return createZoteroConnectionClient(await loadZoteroSourceConnection(database, connection), { credentialResolver: options.credentials });
	}
	function zotero(connection: string) {
		let client = zoteroClients.get(connection);
		if (!client) zoteroClients.set(connection, (client = openZotero(connection)));
		return client;
	}

	const openAlexCopy = options.openAlex && openAlexCopies(options.openAlex, configuration.maxPdfBytes);

	/** The places that send a publication's PDF without charging for it, the one it was imported from first. */
	function* places({ connection, source, pdf }: Publication): Generator<{ outcome: Outcome; fetch: () => Promise<Uint8Array | null> }> {
		const attachment = /^sources\/zotero\/[^/]+\/([A-Z0-9]{8})\//u.exec(pdf)?.[1];
		if (attachment && connection) {
			yield {
				outcome: "from Zotero",
				async fetch() {
					const { client, prefix } = await zotero(connection);
					return (await client.downloadAttachment(prefix, attachment, configuration.maxPdfBytes)).bytes;
				},
			};
		}
		const work = /\/(W\d+):pdf\//u.exec(pdf)?.[1];
		const link = source && originalPdfUrl(source);
		if (link) yield { outcome: "from the web", fetch: () => downloadPaperPdf(link, source, { maxBytes: configuration.maxPdfBytes, memory, openalexId: work, quick: !options.fullSearch, stored: options.fullSearch?.stored }) };
		if (work && openAlexCopy) yield { outcome: "from OpenAlex", fetch: () => openAlexCopy(work) };
	}

	/** Whether this is the file that was imported, or one that reads the same. */
	async function isSamePaper(row: Publication, bytes: Uint8Array) {
		if (createHash("sha256").update(bytes).digest("hex") === row.sha256) return true;
		const read = await processPdfInWorkers(bytes).catch(() => null);
		if (!read) return false;
		const [saved] = await database.select({ text: item.fullTextPDF }).from(item).where(eq(item.key, row.key));
		return sameReading(saved?.text ?? null, read.text);
	}

	/** The paper's PDF from the first place that still sends the same one. */
	async function samePaper(row: Publication): Promise<Found | null> {
		for (const { outcome, fetch } of places(row)) {
			const bytes = await fetch().catch(() => null);
			if (!bytes) continue;
			if (await isSamePaper(row, bytes)) return { bytes, outcome };
			console.log(JSON.stringify({ event: "another-version", path: row.pdf, outcome }));
		}
		return null;
	}

	/** Makes the record describe the file R2 now holds: imports reuse what it says, and Zenodo is checked against it. */
	async function describe(row: Publication, bytes: Uint8Array) {
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		const md5 = createHash("md5").update(bytes).digest("hex");
		if (sha256 === row.sha256 && md5 === row.md5 && md5 === row.itemMd5) return;
		// What the record said before, for going back.
		console.log(JSON.stringify({ event: "file-described", key: row.key, path: row.pdf, was: { sha256: row.sha256, md5: row.md5, itemMd5: row.itemMd5, sizeBytes: row.sizeBytes } }));
		await database.transaction(async (transaction) => {
			const described = await transaction
				.update(itemFilePublication)
				.set({ sha256, md5, sizeBytes: bytes.byteLength })
				.where(and(eq(itemFilePublication.itemKey, row.key), eq(itemFilePublication.objectPath, row.pdf)))
				.returning({ key: itemFilePublication.itemKey });
			// An import may have given the record another file meanwhile.
			if (described.length) await transaction.update(item).set({ md5 }).where(eq(item.key, row.key));
		});
	}

	/** The imported PDF R2 already holds, when the record describes another: a run that was stopped can leave one. */
	async function undescribed(row: Publication, held: ReadonlyMap<string, string>) {
		const md5 = held.get(row.pdf);
		if (!md5 || !row.pdf.startsWith("sources/") || (md5 === row.md5 && md5 === row.itemMd5)) return null;
		return r2.published.get("copied PDF", row.pdf);
	}

	/**
	 * The cover as an import makes it from its PDF, or null when it isn't the shape of the one that was saved. It is a
	 * JPEG, also where an early import saved a PNG: what shows an image reads its bytes, not its address.
	 */
	async function sameCover({ cover, coverWidth, coverHeight }: Publication, pdf: Uint8Array | null) {
		if (!pdf || !cover) return null;
		const made = await pdfCoverInWorkers(pdf).catch(() => null);
		if (!made) return null;
		// Covers have been made at several sizes. Pages are laid out by the saved one's shape alone.
		const sameShape = !coverWidth || !coverHeight || Math.abs((made.coverWidth * coverHeight) / (made.coverHeight * coverWidth) - 1) < 0.01;
		return sameShape ? made.cover : null;
	}

	async function sentBySupabase(bucket: "private" | "public", path: string): Promise<Found | null> {
		const imported = bucket === "public" && path.startsWith("sources/");
		if (options.fromSupabase === "nothing" || (options.fromSupabase === "uploads" && imported)) return null;
		return { bytes: await (bucket === "private" ? supabase.downloadPrivate(path) : supabase.downloadPublic(path)), outcome: "from Supabase" };
	}

	async function transfer(bucket: "private" | "public", path: string, find: () => Promise<Found | null>): Promise<Outcome> {
		const found = (await find()) ?? (await sentBySupabase(bucket, path));
		if (!found) return "left in Supabase";
		return (await copy(bucket, path, found)) ? found.outcome : "removed meanwhile";
	}

	/** Copies one file unless R2 holds it: with the bytes `find` comes up with, or else from Supabase when that is allowed. */
	async function settle({ kind, path, size = 0 }: { kind: Kind; path: string; size?: number }, held: ReadonlyMap<string, string>, find: () => Promise<Found | null>) {
		const outcome = held.has(path)
			? "already there"
			: await transfer(kind === "drafts" ? "private" : "public", path, find).catch((error: unknown): Outcome => {
					console.error(JSON.stringify({ event: "file-not-copied", path, error: error instanceof Error ? error.message : String(error) }));
					return "failed";
				});
		count(outcome, kind, size);
		return outcome;
	}

	async function copyPublication(row: Publication, held: ReadonlyMap<string, string>) {
		let pdf: Uint8Array | null = null;
		const outcome = await settle({ kind: "pdfs", path: row.pdf, size: row.sizeBytes }, held, async () => {
			const found = await samePaper(row);
			pdf = found?.bytes ?? null;
			return found;
		});
		try {
			const copied = ["from the web", "from Zotero", "from OpenAlex"].includes(outcome) ? pdf : await undescribed(row, held);
			if (copied) await describe(row, copied);
		} catch (error) {
			// The next run finds the two differ and describes the file then.
			console.error(JSON.stringify({ event: "file-not-described", path: row.pdf, error: error instanceof Error ? error.message : String(error) }));
		}
		if (!row.cover) return;
		await settle({ kind: "covers", path: row.cover }, held, async () => {
			const bytes = await sameCover(row, pdf ?? (await r2.published.get("copied PDF", row.pdf)));
			return bytes && { bytes, outcome: "made from its PDF", contentType: "image/jpeg" };
		});
	}

	let settled = 0;
	/** Runs a few at once, each lane taking the next as it finishes one, so a slow site holds up only its own lane. */
	async function inLanes<T>(work: AsyncGenerator<T>, run: (one: T) => Promise<void>) {
		await Promise.all(Array.from({ length: options.lanes }, async () => {
			for (let one = await work.next(); !one.done; one = await work.next()) {
				await run(one.value);
				settled += 1;
				if (settled % BATCH === 0) options.onProgress(tally);
			}
		}));
	}

	// Drafts, files under review and withdrawn ones. They are few, and nothing but Supabase has them.
	const heldDrafts = await r2.unpublished.list("private listing");
	await inLanes(eachOf(await supabase.listPrivate()), async (path) => void (await settle({ kind: "drafts", path }, heldDrafts, async () => null)));
	const held = await r2.published.list("public listing");
	await inLanes(publications(database), (row) => copyPublication(row, held));
	return tally;
}
