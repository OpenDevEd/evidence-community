import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { itemLink, type ItemLinkKind } from "@/db/schema/tables/itemLink";
import { sourceReference } from "@/db/schema/topics";
import { chunkValues } from "@/lib/chunk-values";

export type SourcePair = { fromKey: string; toKey: string };
type Owner = { origin: string; kind: ItemLinkKind } | { sourceConnectionKey: string };

export const sourcePairId = (pair: SourcePair) => `${pair.fromKey}\u0000${pair.toKey}`;

/** A resolved link names a library record. A reference keeps an external ID even before the record arrives. */
function pairTable(owner: Owner) {
	if ("origin" in owner) {
		return {
			table: itemLink,
			fromKey: itemLink.fromKey,
			toKey: itemLink.toKey,
			scope: and(eq(itemLink.origin, owner.origin), eq(itemLink.kind, owner.kind)),
			insert: sql`INSERT INTO ${itemLink} ("fromKey", "toKey", kind, origin) SELECT f, t, ${owner.kind}, ${owner.origin}`,
		};
	}
	return {
		table: sourceReference,
		fromKey: sourceReference.itemKey,
		toKey: sourceReference.targetRecordKey,
		scope: eq(sourceReference.sourceConnectionKey, owner.sourceConnectionKey),
		insert: sql`INSERT INTO ${sourceReference} ("sourceConnectionKey", "itemKey", "targetRecordKey") SELECT ${owner.sourceConnectionKey}, f, t`,
	};
}

/** Send two arrays per batch rather than preparing a parameter for each end of every link. */
function* pairBatches(pairs: SourcePair[]) {
	for (const chunk of chunkValues(pairs, 1_000)) {
		const from = sql.param(chunk.map((pair) => pair.fromKey));
		const to = sql.param(chunk.map((pair) => pair.toKey));
		yield sql`unnest(${from}::varchar[], ${to}::varchar[]) AS pairs(f, t)`;
	}
}

/** The ingestion transaction serializes writers for this source. Keep unchanged rows and their creation dates. */
export async function replaceSourcePairs(
	tx: Database | DatabaseTransaction,
	owner: Owner,
	fromKeys: string[] | "all",
	wanted: SourcePair[],
) {
	if (fromKeys !== "all" && !fromKeys.length) return { added: [], removed: [] };
	const { table, fromKey, toKey, scope, insert } = pairTable(owner);
	const existing = await tx.select({ fromKey, toKey }).from(table)
		.where(and(scope, fromKeys === "all" ? undefined : inArray(fromKey, fromKeys)));

	const additions = new Map<string, SourcePair>();
	for (const pair of wanted) additions.set(sourcePairId(pair), pair);
	const removed = existing.filter((pair) => !additions.delete(sourcePairId(pair)));
	const added = [...additions.values()];
	for (const pairs of pairBatches(removed)) {
		await tx.delete(table).where(and(scope, sql`(${fromKey}, ${toKey}) IN (SELECT f, t FROM ${pairs})`));
	}
	for (const pairs of pairBatches(added)) {
		await tx.execute(sql`${insert} FROM ${pairs}`);
	}
	return { added, removed };
}
