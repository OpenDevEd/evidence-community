import { outbox } from "@opendeved/evidence-library-core";
import { and, eq, sql } from "drizzle-orm";

import type { DatabaseTransaction } from "@/db/database-schema";
import { matchesItemKeys, recordKeyArray } from "@/db/record-queries";
import { collection } from "@/db/schema/tables/collection";
import { chunkValues } from "@/lib/chunk-values";
import { collectionBranchKeys } from "@/lib/collections";

/** A folder already deleted before its parent stays deleted when the parent returns. */
export function collectionRestoreCohortKeys(
	rows: Array<{
		deleted: number | null;
		deletedAt: Date | null;
		key: string;
		parentCollection: string | null;
	}>,
	rootKey: string,
	deletedAt: Date,
) {
	const descendantKeys = collectionBranchKeys(rows, [rootKey]);
	const cohortTime = deletedAt.getTime();
	return rows
		.filter(
			(row) =>
				descendantKeys.has(row.key) &&
				row.deleted === 1 &&
				row.deletedAt?.getTime() === cohortTime,
		)
		.map(({ key }) => key);
}

/** Restoring an orphan moves it to the top, whether the library or a source owns it. */
export function restoredParent(
	rows: readonly Pick<typeof collection.$inferSelect, "key" | "deleted">[],
	key: string | null,
) {
	return key && rows.some(row => row.key === key && row.deleted !== 1) ? key : null;
}

export function changeCollectionBranch(
	transaction: DatabaseTransaction,
	sourceConnectionKey: string,
	keys: string[],
	operation: "delete" | "restore",
	now: Date,
) {
	const deleting = operation === "delete";
	return transaction
		.update(collection)
		.set({
			deleted: deleting ? 1 : 0,
			deletedAt: deleting ? now : null,
			revision: sql`${collection.revision} + 1`,
			updatedAt: now,
		})
		.where(and(
			matchesItemKeys(collection.key, keys),
			eq(collection.sourceConnectionKey, sourceConnectionKey),
			deleting ? eq(collection.deleted, 0) : undefined,
		))
		.returning();
}

export async function emitBranchEvents(
	transaction: DatabaseTransaction,
	entityType: "item" | "collection",
	rows: Array<{ key: string; revision: number }>,
	operation: "delete" | "upsert",
) {
	for (const batch of chunkValues(rows, 1_000)) {
		await transaction.execute(sql`
			insert into ${outbox} ("entityType", "entityKey", "operation", "revision")
			select ${entityType}, key, ${operation}, revision
			from unnest(
				${recordKeyArray(batch.map(row => row.key))},
				${sql.param(batch.map(row => row.revision))}::bigint[]
			) as changed(key, revision)
		`);
	}
}
