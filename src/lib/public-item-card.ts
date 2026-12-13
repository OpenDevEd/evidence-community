import type { LibraryServerConfig } from "@/config/library-config/schema";
import { readPublicDois } from "@/lib/publication/public-identifiers";
import { matchesItemKeys } from "@/db/record-queries";
import { publicItemVisibility, publicParentVisibility } from "@/lib/public-item-visibility";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "@/db/database-schema";
import { item } from "@/db/schema/tables/item";
import { itemTags } from "@/lib/item-tags";
import { publicFrontPdf } from "@/lib/attachment-visibility";
import { publicTagRules } from "@/lib/tags";

type Reader = Pick<Database, "select">;
type CardFile = "cover" | "pdf";

/** Read just the candidate files in the parent's snapshot. Keep the list in key
 * order so the public page and its card choose the same front PDF. */
function cardFiles(database: Reader, hiddenTags: readonly string[], file: CardFile) {
	const child = alias(item, "cardFile");
	const files = database.select({
		key: child.key, deleted: child.deleted, itemType: child.itemType, contentType: child.contentType,
		linkMode: child.linkMode, url: child.url, PDFCoverPageImage: child.PDFCoverPageImage,
		PDFCoverPageWidth: child.PDFCoverPageWidth, PDFCoverPageHeight: child.PDFCoverPageHeight,
		tags: itemTags(child.key),
	}).from(child).where(and(
		eq(child.parentItem, item.key),
		file === "pdf" ? and(isNull(item.parentItem), eq(sql`lower(${child.contentType})`, "application/pdf")) :
			and(isNull(item.PDFCoverPageImage), isNotNull(child.PDFCoverPageImage), publicItemVisibility(database, hiddenTags, child)),
	));
	return {
		sourceConnectionKey: item.sourceConnectionKey, licence: item.licence, fileAccess: item.fileAccess,
		attachmentsData: sql<Awaited<typeof files> | null>`(select json_agg(f order by f."key") from (${files}) f)`,
	};
}

/** Home shelves only need a first page. Skip citation data and provider lookups. */
export async function getPublicItemCovers(database: Reader, keys: readonly string[], config: LibraryServerConfig): Promise<Record<string, string>> {
	if (!keys.length) return {};
	const rules = publicTagRules(config);
	const rows = await database.select({
		key: item.key, ...cardFiles(database, rules.hidden, "cover"),
	}).from(item).where(and(matchesItemKeys(item.key, keys), publicParentVisibility(database, rules.hidden)))
		.prepare(`shelf_covers_${rules.hidden.length}`).execute();
	return Object.fromEntries(rows.flatMap(row => {
		const cover = publicFrontPdf(row, rules)?.PDFCoverPageImage;
		return cover ? [[row.key, cover]] : [];
	}));
}

/** Public card metadata in one batch. Drafts and PDF text never leave this read. */
export async function getPublicItemCards(
	database: Reader,
	keys: readonly string[],
	config: LibraryServerConfig,
	file: CardFile = "cover",
) {
	if (!keys.length) return [];
	const rules = publicTagRules(config);
	const records = await database.select({
		key: item.key, topics: item.topics, revision: item.revision, title: item.title, itemType: item.itemType,
		creators: item.creators, date: item.date, DOI: item.DOI, extra: item.extra, abstractNote: item.abstractNote,
		PDFCoverPageImage: item.PDFCoverPageImage, PDFCoverPageWidth: item.PDFCoverPageWidth,
		PDFCoverPageHeight: item.PDFCoverPageHeight, numPages: item.numPages,
		...cardFiles(database, rules.hidden, file),
	}).from(item).where(and(matchesItemKeys(item.key, keys), publicParentVisibility(database, rules.hidden))).prepare(`card_files_${file}_${rules.hidden.length}`).execute();
	if (!records.length) return [];
	const dois = await readPublicDois(database, records, config.services.publication, rules.hidden);
	return records.map(({ extra: _extra, sourceConnectionKey, licence, fileAccess, attachmentsData, ...card }) => {
		const pdf = publicFrontPdf({ sourceConnectionKey, licence, fileAccess, attachmentsData }, rules);
		return {
			...card,
			topics: config.topics.enabled ? card.topics : [],
			...(file === "pdf" && { pdf }),
			...(file === "cover" && pdf && {
				PDFCoverPageImage: pdf.PDFCoverPageImage,
				PDFCoverPageWidth: pdf.PDFCoverPageWidth,
				PDFCoverPageHeight: pdf.PDFCoverPageHeight,
			}),
			DOI: dois.get(card.key)!.DOI,
		};
	});
}

export async function getPublicItemCard(database: Reader, key: string, config: LibraryServerConfig) {
	return (await getPublicItemCards(database, [key], config))[0] ?? null;
}
