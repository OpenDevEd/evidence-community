import { pgTable, varchar } from "drizzle-orm/pg-core";

/**
 * An old record key that `/lib/{key}` sends to the record's current key, when `generation.redirects` is on: a key the
 * record had here before, or its key on an earlier site at this address (`isEarlierSiteRecordKey`).
 */
export const itemRedirect = pgTable("itemRedirect", {
	fromKey: varchar("fromKey").primaryKey(),
	toKey: varchar("toKey").notNull(),
});
