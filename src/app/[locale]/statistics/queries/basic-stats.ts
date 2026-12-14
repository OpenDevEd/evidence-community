import { publicItemVisibility, publicParentVisibility } from "@/lib/public-item-visibility";
import { item } from "@/db/schema/tables/item";
import { communityAddedAt, publicationReceipt } from "@/db/item-columns";
import { itemInstitution } from "@/db/schema/tables/itemInstitution";
import { itemToCollection } from "@/db/schema/tables/itemToCollection";
import { type AnyColumn, and, eq, isNotNull, ne, sql, desc } from "drizzle-orm";
import { counted, type CountedLibrary } from "./citation-measure";
import { percentage } from "./percentage";

export type ItemTypeStats = {
	itemType: string;
	count: number;
	percentage: number;
};

export type YearStats = {
	year: string;
	count: number;
};

export type FieldStats = {
	field: string;
	filledCount: number;
	percentage: number;
};

export type AttachmentStats = {
	totalAttachments: number;
	itemsWithAttachments: number;
	/** Publications with a PDF among their attachments. */
	itemsWithPdf: number;
	attachmentPercentage: number;
};

export type CitationYearStats = {
	year: string;
	totalCitations: number;
	itemCount: number;
	avgCitationsPerItem: number;
};

async function getItemTypeStats({ tx }: CountedLibrary, total: number): Promise<ItemTypeStats[]> {
	const rows = await tx.select({ itemType: item.itemType, count: sql<number>`count(*)::int` })
		.from(counted).innerJoin(item, eq(item.key, counted.key))
		.groupBy(item.itemType).orderBy(desc(sql`count(*)`));
	return rows.map(({ itemType, count }) => ({ itemType, count, percentage: percentage(count, total) }));
}

/** Join one row per publication, however many collections or institutions
 * it has. This avoids a separate lookup of both tables for every record. */
async function getFieldCompleteness({ tx }: CountedLibrary, totalItems: number): Promise<FieldStats[]> {
	const records = tx.selectDistinct({ key: itemInstitution.itemKey })
		.from(itemInstitution).where(eq(itemInstitution.source, "record")).as("records");
	const collections = tx.selectDistinct({ key: itemToCollection.itemKey }).from(itemToCollection).as("collections");
	const filled = (column: AnyColumn) => sql<number>`count(*) filter (where ${column} <> '')::int`;
	const [counts] = await tx
		.select({
			title: filled(item.title),
			abstractNote: filled(item.abstractNote),
			DOI: filled(item.DOI),
			url: filled(item.url),
			date: filled(item.date),
			institution: sql<number>`count(${records.key})::int`,
			creators: sql<number>`count(${item.creators})::int`,
			pages: filled(item.pages),
			volume: filled(item.volume),
			issue: filled(item.issue),
			collections: sql<number>`count(${collections.key})::int`,
			languageName: filled(item.languageName),
		})
		.from(counted)
		.innerJoin(item, eq(item.key, counted.key))
		.leftJoin(records, eq(records.key, counted.key))
		.leftJoin(collections, eq(collections.key, counted.key));

	return Object.entries(counts).map(([field, filledCount]) => ({
		field,
		filledCount,
		percentage: percentage(filledCount, totalItems),
	}));
}

async function getAttachmentStats(
	{ tx }: CountedLibrary, total: number, hiddenTags: readonly string[],
): Promise<AttachmentStats> {
	// Both the file and the publication holding it have to be visible.
	const [stats] = await tx.select({
		totalAttachments: sql<number>`count(*)::int`,
		itemsWithAttachments: sql<number>`count(distinct ${item.parentItem})::int`,
		itemsWithPdf: sql<number>`count(distinct ${item.parentItem}) filter (where ${item.contentType} = 'application/pdf')::int`,
	}).from(item).innerJoin(counted, eq(counted.key, item.parentItem))
		.where(publicItemVisibility(tx, hiddenTags));
	return { ...stats, attachmentPercentage: percentage(stats.itemsWithAttachments, total) };
}

async function getRecentActivity({ tx }: CountedLibrary) {
	const day = sql<string>`DATE(${communityAddedAt})`;
	return tx.select({ date: day, count: sql<number>`count(*)::int` })
		.from(item).innerJoin(counted, eq(counted.key, item.key))
		.leftJoin(...publicationReceipt)
		.where(sql`${communityAddedAt} >= CURRENT_DATE - INTERVAL '30 days'`)
		.groupBy(day).orderBy(desc(day));
}

/** Read the same snapshot as the citation breakdown. The top lists each have
 * their own limit, so a rare journal is never sent to the application. */
export async function getBasicStats(library: CountedLibrary, total: number, hiddenTags: readonly string[]) {
	function mostFrequent(field: typeof item.publisher | typeof item.publicationTitle | typeof item.languageName, limit: number) {
		// These fields are often sparse, so filter them before checking visibility.
		return library.tx.select({ label: field, count: sql<number>`count(*)`.mapWith(Number) })
			.from(item)
			.where(and(isNotNull(field), ne(field, ""), publicParentVisibility(library.tx, hiddenTags)))
			.groupBy(field).orderBy(desc(sql`count(*)`)).limit(limit);
	}

	return {
		itemTypes: await getItemTypeStats(library, total),
		fieldCompleteness: await getFieldCompleteness(library, total),
		attachmentStats: await getAttachmentStats(library, total, hiddenTags),
		topPublishers: (await mostFrequent(item.publisher, 15)).map(({ label, count }) => ({ publisher: label!, count })),
		topJournals: (await mostFrequent(item.publicationTitle, 15)).map(({ label, count }) => ({ journal: label!, count })),
		languageDistribution: (await mostFrequent(item.languageName, 10)).map(({ label, count }) => ({ language: label!, count })),
		recentActivity: await getRecentActivity(library),
	};
}
