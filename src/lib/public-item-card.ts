import type { LibraryServerConfig } from "@/config/library-config/schema";
import { publicRecordReader } from "@/lib/publication/public-identifiers";
import { recordRead } from "@/db/record-queries";
import { cardFiles, type CardFile } from "@/lib/public-item-files";
import { publicParentVisibility } from "@/lib/public-item-visibility";
import { and } from "drizzle-orm";
import type { Database } from "@/db/database-schema";
import { item } from "@/db/schema/tables/item";
import { publicFrontPdf } from "@/lib/attachment-visibility";
import { publicTagRules } from "@/lib/tags";

type Reader = Pick<Database, "select">;

/** Home shelves only need a first page. Skip citation data and provider lookups. */
export async function getPublicItemCovers(database: Reader, keys: readonly string[], config: LibraryServerConfig): Promise<Record<string, string>> {
	if (!keys.length) return {};
	const rules = publicTagRules(config);
	const records = recordRead(keys);
	const rows = await database.select({
		key: item.key, ...cardFiles(database, rules.hidden, "cover"),
	}).from(item).where(and(records.match(item.key), publicParentVisibility(database, rules.hidden)))
		.prepare(records.name(`shelf_covers_${rules.hidden.length}`)).execute();
	return Object.fromEntries(rows.flatMap(row => {
		const cover = publicFrontPdf(row, rules)?.PDFCoverPageImage;
		return cover ? [[row.key, cover]] : [];
	}));
}

function cardReader(file: CardFile) {
	return publicRecordReader(`card_files_${file}`, "doi", (database, hidden) => ({
		topics: item.topics, revision: item.revision, title: item.title, itemType: item.itemType,
		creators: item.creators, date: item.date, DOI: item.DOI, extra: item.extra, abstractNote: item.abstractNote,
		PDFCoverPageImage: item.PDFCoverPageImage, PDFCoverPageWidth: item.PDFCoverPageWidth,
		PDFCoverPageHeight: item.PDFCoverPageHeight, numPages: item.numPages,
		...cardFiles(database, hidden, file),
	}));
}

const cards = { pdf: cardReader("pdf"), cover: cardReader("cover") };

/** Public card metadata in one batch. Drafts and PDF text never leave this read. */
export async function getPublicItemCards(
	database: Reader,
	keys: readonly string[],
	config: LibraryServerConfig,
	file: CardFile = "cover",
) {
	if (!keys.length) return [];
	const rules = publicTagRules(config);
	const records = await cards[file](database, keys, config);
	return records.map(row => {
		const { extra: _extra, publicationIdentifiers: _identifiers, sourceConnectionKey, licence, fileAccess, attachmentsData, ...card } = row;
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
		};
	});
}

export async function getPublicItemCard(database: Reader, key: string, config: LibraryServerConfig) {
	return (await getPublicItemCards(database, [key], config))[0] ?? null;
}
