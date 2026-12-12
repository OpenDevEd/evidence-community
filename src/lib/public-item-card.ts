import { CITATION_RECORD_COLUMNS } from "@/lib/citation-record-columns";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { readPublicDoiAttachments, readPublicIdentifiers } from "@/lib/publication/public-identifiers";
import { resolvePublicDoi } from "@/lib/publication/publication-identifier-summary";
import { publicItemVisibility, publicParentVisibility } from "@/lib/public-item-visibility";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "@/db/database-schema";
import { item } from "@/db/schema/tables/item";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { filterPublicAttachments, frontPdf, isVisiblePdfAttachment } from "@/lib/attachment-visibility";
import { readItemTags } from "@/lib/item-tags";
import { publicTagRules } from "@/lib/tags";

/** A card needs only the front PDF. Read the file, its tags and its parent's
 * access policy together. The full search projection also reads every PDF's text. */
async function publicCardPdfs(database: Pick<Database, "select">, keys: string[], config: LibraryServerConfig) {
	const parent = alias(item, "pdfParent");
	const rules = publicTagRules(config);
	const rows = await database.select({
		parent: {
			key: parent.key, sourceConnectionKey: parent.sourceConnectionKey,
			licence: parent.licence, fileAccess: parent.fileAccess,
		},
		file: {
			key: item.key, deleted: item.deleted, itemType: item.itemType, contentType: item.contentType,
			linkMode: item.linkMode, url: item.url, PDFCoverPageImage: item.PDFCoverPageImage,
			tags: sql<string[]>`array(select ${itemToTag.tagName} from ${itemToTag} where ${itemToTag.itemKey} = ${item.key})`,
		},
	}).from(item).innerJoin(parent, eq(item.parentItem, parent.key)).where(and(
		inArray(item.parentItem, keys), eq(sql`lower(${item.contentType})`, "application/pdf"),
		isNull(parent.parentItem), publicParentVisibility(database, config.content.tags.hidden, parent),
	)).orderBy(asc(item.key));
	const pdfs = new Map<string, (typeof rows)[number]["file"]>();
	for (const [key, files] of Map.groupBy(rows, row => row.parent.key)) {
		const visible = filterPublicAttachments({
			...files[0]!.parent, attachmentsData: files.map(row => row.file),
		}, rules);
		const pdf = frontPdf(visible?.filter(isVisiblePdfAttachment) ?? []);
		if (pdf) pdfs.set(key, pdf);
	}
	return pdfs;
}

/** Public card metadata in one batch; drafts and PDF text never leave this read. */
export async function getPublicItemCards(
	database: Pick<Database, "query" | "select">,
	keys: readonly string[],
	config: LibraryServerConfig,
	purpose: "card" | "citation" | "topics" = "card",
) {
	if (!keys.length) return [];
	const includeCitationFields = purpose === "citation";
	const hiddenTags = config.content.tags.hidden;
	const records = await database.query.item.findMany({
		where: and(inArray(item.key, [...keys]), publicParentVisibility(database, hiddenTags)),
		columns: {
			...(includeCitationFields ? Object.fromEntries(CITATION_RECORD_COLUMNS.map(column => [column, true as const])) : {}),
			key: true,
			topics: true,
			revision: true,
			title: true,
			itemType: true,
			creators: true,
			date: true,
			DOI: true,
			extra: true,
			abstractNote: true,
			PDFCoverPageImage: true,
			PDFCoverPageWidth: true,
			PDFCoverPageHeight: true,
			numPages: true,
			deleted: true,
			parentItem: true,
		},
	});
	const publicKeys = records.map(record => record.key);
	if (!publicKeys.length) return [];
	const [identifiers, doiAttachments, covers, tags, pdfs] = await Promise.all([
		readPublicIdentifiers(database, records, config.services.publication),
		readPublicDoiAttachments(database, publicKeys, hiddenTags),
		purpose === "topics" ? [] : database.select({
			parentItem: item.parentItem,
			PDFCoverPageImage: item.PDFCoverPageImage,
			PDFCoverPageWidth: item.PDFCoverPageWidth,
			PDFCoverPageHeight: item.PDFCoverPageHeight,
		}).from(item).where(and(
			inArray(item.parentItem, publicKeys), isNotNull(item.PDFCoverPageImage),
			publicItemVisibility(database, hiddenTags),
		)).orderBy(asc(item.key)),
		readItemTags(database, includeCitationFields ? publicKeys : []),
		purpose === "topics" ? publicCardPdfs(database, publicKeys, config) : undefined,
	]);
	const coverByParent = new Map<string, Omit<(typeof covers)[number], "parentItem">>();
	for (const { parentItem, ...cover } of covers) {
		if (parentItem && !coverByParent.has(parentItem)) coverByParent.set(parentItem, cover);
	}
	return records.map(({ deleted: _deleted, parentItem: _parent, extra, ...card }) => ({
		...card,
		topics: config.topics.enabled ? card.topics : [],
		...(includeCitationFields ? { extra, tags: tags.get(card.key) ?? [] } : {}),
		...(pdfs ? { pdf: pdfs.get(card.key) } : {}),
		...(!card.PDFCoverPageImage ? coverByParent.get(card.key) : undefined),
		DOI: resolvePublicDoi({ ...card, extra, attachments: doiAttachments.get(card.key), publicationIdentifiers: identifiers.get(card.key) }),
	}));
}

export async function getPublicItemCard(database: Pick<Database, "query" | "select">, key: string, config: LibraryServerConfig) {
	return (await getPublicItemCards(database, [key], config))[0] ?? null;
}
