import type { LibraryServerConfig } from "@/config/library-config/schema";
import { and, eq, inArray, isNull, notExists, notInArray, sql, type AnyColumn } from "drizzle-orm";
import type { Database } from "@/db/database-schema";
import { recordRead } from "@/db/record-queries";
import { item } from "@/db/schema/tables/item";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { itemReading } from "@/db/schema/readings";
import { EXCLUDED_ITEM_TYPES } from "@/constants/items";

type Reader = Pick<Database, "select">;
type ItemRow = { deleted: AnyColumn; key: AnyColumn };
type ParentRow = ItemRow & { itemType: AnyColumn; parentItem: AnyColumn };

export function noHiddenTag(database: Reader, hiddenTags: readonly string[], key: AnyColumn) {
	if (!hiddenTags.length) return undefined;
	return notExists(database.select({ key: itemToTag.itemKey }).from(itemToTag).where(and(
		eq(itemToTag.itemKey, key),
		inArray(sql`lower(${itemToTag.tagName})`, hiddenTags.map(tag => tag.toLowerCase())),
	)));
}

function passesTagsAndScreening(database: Reader, hiddenTags: readonly string[], row: ItemRow) {
	return and(
		noHiddenTag(database, hiddenTags, row.key),
		// Keep the partial index usable even when PostgreSQL shares the plan across requests.
		notExists(database.select({ key: itemReading.itemKey }).from(itemReading).where(and(eq(itemReading.itemKey, row.key), sql`${itemReading.screenedOut}`))),
	);
}

// Keep these comparisons on the columns. With coalesce PostgreSQL underestimated the number
// of parents and checked screening one record at a time on a whole-library count.
const notDeleted = (row: ItemRow) => sql`(${row.deleted} is null or ${row.deleted} <> 1)`;

/** Published items including attachments. The row may be an alias in a subquery. */
export function publicItemVisibility(database: Reader, hiddenTags: readonly string[], row: ItemRow = item) {
	return and(notDeleted(row), passesTagsAndScreening(database, hiddenTags, row));
}

/** Apply to live parents. The sitemap selects those parents with its own index predicate. */
export function passesPublicationFilters(database: Reader, hiddenTags: readonly string[], row: ParentRow = item) {
	return and(passesTagsAndScreening(database, hiddenTags, row), isRecordType(row.itemType));
}

/** Attachments, notes and annotations are never records of their own. */
export function isRecordType(column: AnyColumn) {
	return notInArray(sql`${column}::text`, EXCLUDED_ITEM_TYPES);
}

export function publicParentVisibility(database: Reader, hiddenTags: readonly string[], row: ParentRow = item) {
	return and(notDeleted(row), sql`(${row.parentItem} is null or ${row.parentItem} = '')`, passesPublicationFilters(database, hiddenTags, row));
}

/** Match isPublicTopLevelItem in the record projection, which requires a null parent even for legacy rows. */
export function projectedParentVisibility(database: Reader, hiddenTags: readonly string[]) {
	return and(isNull(item.parentItem), publicParentVisibility(database, hiddenTags));
}

/** The keys given that name a public record now, each once, in the order given: what the database says, which the search index follows a moment later. */
export async function publicKeys(config: LibraryServerConfig, database: Pick<Database, "select">, keys: string[], { lock = false } = {}) {
	const unique = [...new Set(keys)];
	const records = recordRead(unique);
	const hidden = config.content.tags.hidden;
	const query = database.select({ key: item.key }).from(item).where(and(publicParentVisibility(database, hidden), records.match(item.key)));
	// Locked, a record read as public can't be deleted before the caller's transaction ends.
	const rows = await (lock ? query.for("share", { of: item }) : records.prepareSingle(`public_key_${hidden.length}`, query));
	if (records.one) return rows.length ? unique : [];
	const live = new Set(rows.map((row) => row.key));
	return unique.filter((key) => live.has(key));
}
