import { sql, type AnyColumn } from "drizzle-orm";
import type { Database } from "@/db/database-schema";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { matchesItemKeys } from "./public-item-visibility";

/** Fetch tags alongside a file, including when it has none. */
export function itemTags(key: AnyColumn) {
	return sql<string[]>`array(select ${itemToTag.tagName} from ${itemToTag} where ${itemToTag.itemKey} = ${key})`.as("tags");
}

export async function readItemTags(database: Pick<Database, "select">, keys: readonly string[]) {
	const tagsByKey = new Map<string, string[]>();
	if (!keys.length) return tagsByKey;
	const rows = await database.select({ itemKey: itemToTag.itemKey, tagName: itemToTag.tagName })
		.from(itemToTag).where(matchesItemKeys(itemToTag.itemKey, keys))
		.prepare("record_tags").execute();
	for (const row of rows) {
		const tags = tagsByKey.get(row.itemKey);
		if (tags) tags.push(row.tagName);
		else tagsByKey.set(row.itemKey, [row.tagName]);
	}
	return tagsByKey;
}
