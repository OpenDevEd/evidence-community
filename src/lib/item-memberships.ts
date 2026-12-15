import { sql, type AnyColumn } from "drizzle-orm";
import type { Database } from "@/db/database-schema";
import { itemMetadataColumns } from "@/db/item-columns";
import { item } from "@/db/schema/tables/item";
import { itemToCollection } from "@/db/schema/tables/itemToCollection";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { recordRead } from "@/db/record-queries";

/** Fetch tags alongside a file, including when it has none. */
export function itemTags(key: AnyColumn) {
	return sql<string[]>`array(select ${itemToTag.tagName} from ${itemToTag} where ${itemToTag.itemKey} = ${key})`.as("tags");
}

/** Read both lists with the record, without multiplying rows by tags and folders. */
export const itemMemberships = {
	tags: itemTags(item.key),
	collectionKeys: sql<string[]>`array(select ${itemToCollection.collectionKey} from ${itemToCollection} where ${itemToCollection.itemKey} = ${item.key})`,
};

export const itemWithMemberships = { item: itemMetadataColumns, ...itemMemberships };

export async function readItemTags(database: Pick<Database, "select">, keys: readonly string[]) {
	const tagsByKey = new Map<string, string[]>();
	if (!keys.length) return tagsByKey;
	const records = recordRead(keys);
	const rows = await database.select({ itemKey: itemToTag.itemKey, tagName: itemToTag.tagName })
		.from(itemToTag).where(records.match(itemToTag.itemKey))
		.prepare(records.name("record_tags")).execute();
	for (const row of rows) {
		const tags = tagsByKey.get(row.itemKey);
		if (tags) tags.push(row.tagName);
		else tagsByKey.set(row.itemKey, [row.tagName]);
	}
	return tagsByKey;
}
