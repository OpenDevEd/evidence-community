import { CITATION_RECORD_COLUMNS } from "@/lib/citation-record-columns";
import { passesPublicationFilters, publicParentVisibility } from "@/lib/public-item-visibility";
import { publicRecordReader } from "@/lib/publication/public-identifiers";
import {
	and,
	asc,
	count,
	max,
	desc,
	sql,
} from "drizzle-orm";

import { getDatabaseForConfig, type Database } from "@/db";
import { item, sitemapCandidate } from "@/db/schema/tables/item";
import { communityAddedAt, publicationReceipt } from "@/db/item-columns";
import { itemTags } from "@/lib/item-memberships";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import type { Item } from "@/app/api/item/types";

/** The extra columns the Atom feed needs on top of nothing else. */
const FEED_RECORD_COLUMNS = [
	"key",
	"title",
	"abstractNote",
	"creators",
	"date",
	"dateAdded",
	"dateModified",
	"updatedAt",
] as const satisfies readonly (typeof CITATION_RECORD_COLUMNS)[number][];

function selectionFor<K extends keyof typeof item.$inferSelect>(columns: readonly K[]) {
	return Object.fromEntries(columns.map(column => [column, item[column]])) as Pick<typeof item, K>;
}

/** Capture the whole-library selection in one database snapshot, in key order, from `offset` on. */
export function buildPublicLibraryKeysQuery(
	database: Database,
	config: LibraryServerConfig,
	limit: number,
	offset = 0,
) {
	return database
		.select({ key: item.key })
		.from(item)
		.where(publicParentVisibility(database, config.content.tags.hidden))
		.orderBy(asc(item.key))
		.limit(limit)
		.offset(offset);
}

/**
 * Records worth a search result: public ones with an abstract. A record without one is only a title and a few names,
 * the thin page search engines skip, so the sitemap leaves it out; its page stays open to visitors and crawlers.
 * `item_sitemap_key_idx` holds exactly these records in key order.
 */
function sitemapRecordCondition(database: Pick<Database, "select">, config: LibraryServerConfig) {
	return and(sitemapCandidate(item), passesPublicationFilters(database, config.content.tags.hidden));
}

/** One sitemap's records, in key order, from `offset` on. Read it through `readSitemapKeys`. */
export function buildSitemapKeysQuery(database: Pick<Database, "select">, config: LibraryServerConfig, limit: number, offset: number) {
	return database.select({ key: item.key }).from(item).where(sitemapRecordCondition(database, config))
		.orderBy(asc(item.key)).limit(limit).offset(offset);
}

/**
 * Runs a sitemap read so that it walks `item_sitemap_key_idx` in key order. PostgreSQL estimates a partial index's
 * condition at about 1% of rows when nearly all of them match, so it picks a bitmap scan instead, which runs the abstract's
 * regular expression again on every row (12.7 s on AIED's 270,000 records, against 1.2 s walking the index). Parallel
 * workers are off as well: under a crawler's burst they ran out of the shared server's 64 MB of shared memory.
 */
async function readWithSitemapIndex<T>(database: Database, read: (transaction: Pick<Database, "select">) => Promise<T>) {
	return database.transaction(async (transaction) => {
		await transaction.execute(sql`SET LOCAL enable_bitmapscan = off`);
		await transaction.execute(sql`SET LOCAL max_parallel_workers_per_gather = 0`);
		return read(transaction);
	});
}

/** One sitemap's record keys, in key order, from `offset` on. */
export async function readSitemapKeys(database: Database, config: LibraryServerConfig, limit: number, offset: number) {
	const rows = await readWithSitemapIndex(database, (transaction) => buildSitemapKeysQuery(transaction, config, limit, offset));
	return rows.map((row) => row.key);
}

/** How many records the sitemaps list. */
export async function countSitemapRecords(database: Database, config: LibraryServerConfig) {
	const [row] = await readWithSitemapIndex(database, (transaction) =>
		transaction.select({ total: count() }).from(item).where(sitemapRecordCondition(transaction, config)));
	return row?.total ?? 0;
}

/** The query behind the Atom feed: newest addition first. */
export function buildNewestRecordsQuery(
	database: Database,
	config: LibraryServerConfig,
	limit: number,
) {
	return database
		.select(selectionFor(FEED_RECORD_COLUMNS))
		.from(item)
		.leftJoin(...publicationReceipt)
		.where(publicParentVisibility(database, config.content.tags.hidden))
		.orderBy(desc(communityAddedAt), desc(item.key))
		.limit(limit);
}

/** Capture only keys, in one database snapshot; the caller rejects the extra row. */
export async function readPublicLibraryKeys(config: LibraryServerConfig, limit: number) {
	const database = await getDatabaseForConfig(config);
	return (await buildPublicLibraryKeysQuery(database, config, limit)).map(row => row.key);
}

const citationRecords = publicRecordReader("citation_record", "summary", () => ({
	...selectionFor(CITATION_RECORD_COLUMNS),
	tags: itemTags(item.key),
}));

/** The held order comes from the selection; bibliographic fields and visibility come from PostgreSQL. */
export async function readCitationRecordsByKeys(config: LibraryServerConfig, keys: string[]): Promise<Item[]> {
	if (!keys.length) return [];
	const database = await getDatabaseForConfig(config);
	const records = await citationRecords(database, keys, config);
	const byKey = new Map(records.map(record => [record.key, record as Item]));
	return keys.flatMap(key => byKey.has(key) ? [byKey.get(key)!] : []);
}

export async function readNewestRecords(
	config: LibraryServerConfig,
	limit: number,
): Promise<Item[]> {
	const database = await getDatabaseForConfig(config);
	const records = await buildNewestRecordsQuery(database, config, limit);

	return records as unknown as Item[];
}

/** Count the same public records used by library exports, without search filters. */
export async function readPublicLibraryStatus(database: Database, config: LibraryServerConfig) {
	const [status] = await database.select({
		totalItems: count(),
		latestPublicationUpdatedAt: max(item.updatedAt),
	}).from(item).where(publicParentVisibility(database, config.content.tags.hidden));
	return status;
}

export type PublicLibraryStatus = Awaited<ReturnType<typeof readPublicLibraryStatus>>;
