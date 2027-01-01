import { createHash } from "node:crypto";

import { and, asc, eq, gt } from "drizzle-orm";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import type { Database } from "@/db/database-schema";
import { itemFilePublication, sourceSnapshot } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { originalPdfUrl } from "@/lib/source-ingestion/openalex/attachment-processor";
import { downloadPaperPdf } from "@/lib/source-ingestion/openalex/pdf-download";
import { createSupabaseFileStorage, fileContentType } from "./file-storage";
import { processPdfInWorkers } from "./pdf-pool";
import { r2Folders } from "./r2-file-storage";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];
const BATCH = 1_000;

/** Where a copied file's bytes came from, or why it has none in R2 yet. */
type Outcome = "already there" | "from the web" | "made from its PDF" | "from Supabase" | "left in Supabase" | "removed meanwhile" | "failed";

type Kind = "pdfs" | "covers" | "drafts";
type Found = { bytes: Uint8Array; outcome: Outcome };

/** How many files ended each way, and the size of the PDFs among them (a cover's isn't recorded). */
export type CopyTally = Partial<Record<Outcome, { pdfs: number; pdfBytes: number; covers: number; drafts: number }>>;

type Publication = Awaited<ReturnType<typeof publicationsAfter>>[number];

function publicationsAfter(database: Database, key: string) {
	return database
		.select({
			key: itemFilePublication.itemKey,
			pdf: itemFilePublication.objectPath,
			cover: itemFilePublication.coverObjectPath,
			sha256: itemFilePublication.sha256,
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
 * Copies to R2 the files a library stored before it. Supabase charges for what it sends and the web doesn't, so a PDF
 * is first looked for at the address it was imported from, and used only when it is the same file to the byte, and a
 * cover is made again from its PDF. `fromSupabase` has Supabase send the rest; without it they are only counted.
 *
 * Safe to run again, and beside readers, editors and imports: a file R2 holds is left alone, and a copy is kept only
 * while Supabase still holds the file, which a removal takes out of Supabase first (`removeFromBoth`).
 */
export async function copyFilesToR2(database: Database, configuration: StorageConfiguration, options: { fromSupabase: boolean; lanes: number; onProgress: (tally: CopyTally) => void }) {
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

	async function copy(bucket: "private" | "public", path: string, bytes: Uint8Array) {
		const folder = bucket === "public" ? r2.published : r2.unpublished;
		if (!(await supabase.holds(bucket, path))) return false;
		await folder.put("copy", path, bytes, fileContentType(path), bucket === "public" ? 60 : 3600);
		let kept = false;
		try {
			kept = await supabase.holds(bucket, path);
		} finally {
			if (!kept) await folder.remove("copy removal", [path]);
		}
		return kept;
	}

	/** The PDF as it was imported, or null when its address sends another file or none. */
	async function sameFromWeb({ source, pdf, sha256 }: Publication) {
		const link = source && originalPdfUrl(source);
		if (!link) return null;
		const bytes = await downloadPaperPdf(link, source, { maxBytes: configuration.maxPdfBytes, memory, openalexId: /\/(W\d+):pdf\//u.exec(pdf)?.[1], quick: true }).catch(() => null);
		return bytes && createHash("sha256").update(bytes).digest("hex") === sha256 ? bytes : null;
	}

	/** The cover as an import makes it from its PDF, or null when that isn't the kind or size that was saved. */
	async function sameCover({ cover, coverWidth, coverHeight }: Publication, pdf: Uint8Array | null) {
		if (!pdf || !cover || fileContentType(cover) !== "image/jpeg") return null;
		const made = await processPdfInWorkers(pdf).catch(() => null);
		return made && made.coverWidth === coverWidth && made.coverHeight === coverHeight ? made.cover : null;
	}

	async function sentBySupabase(bucket: "private" | "public", path: string): Promise<Found | null> {
		if (!options.fromSupabase) return null;
		return { bytes: await (bucket === "private" ? supabase.downloadPrivate(path) : supabase.downloadPublic(path)), outcome: "from Supabase" };
	}

	async function transfer(bucket: "private" | "public", path: string, find: () => Promise<Found | null>): Promise<Outcome> {
		const found = (await find()) ?? (await sentBySupabase(bucket, path));
		if (!found) return "left in Supabase";
		return (await copy(bucket, path, found.bytes)) ? found.outcome : "removed meanwhile";
	}

	/** Copies one file unless R2 holds it: with the bytes `find` comes up with, or else from Supabase when that is allowed. */
	async function settle({ kind, path, size = 0 }: { kind: Kind; path: string; size?: number }, held: ReadonlySet<string>, find: () => Promise<Found | null>) {
		const outcome = held.has(path)
			? "already there"
			: await transfer(kind === "drafts" ? "private" : "public", path, find).catch((error: unknown): Outcome => {
					console.error(JSON.stringify({ event: "file-not-copied", path, error: error instanceof Error ? error.message : String(error) }));
					return "failed";
				});
		count(outcome, kind, size);
	}

	async function copyPublication(row: Publication, held: ReadonlySet<string>) {
		let pdf: Uint8Array | null = null;
		await settle({ kind: "pdfs", path: row.pdf, size: row.sizeBytes }, held, async () => {
			pdf = await sameFromWeb(row);
			return pdf && { bytes: pdf, outcome: "from the web" };
		});
		if (!row.cover) return;
		await settle({ kind: "covers", path: row.cover }, held, async () => {
			const bytes = await sameCover(row, pdf ?? (await r2.published.get("copied PDF", row.pdf)));
			return bytes && { bytes, outcome: "made from its PDF" };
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
	await inLanes(eachOf(await supabase.listPrivate()), (path) => settle({ kind: "drafts", path }, heldDrafts, async () => null));
	const held = await r2.published.list("public listing");
	await inLanes(publications(database), (row) => copyPublication(row, held));
	return tally;
}
