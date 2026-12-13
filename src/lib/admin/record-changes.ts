import { itemDraft, outbox } from "@opendeved/evidence-library-core";
import { and, sql, type SQL } from "drizzle-orm";

import type { DatabaseTransaction } from "@/db/database-schema";
import { itemMetadataColumns } from "@/db/item-columns";
import { matchesItemKeys, recordKeyArray } from "@/db/record-queries";
import { item } from "@/db/schema/tables/item";
import { chunkValues } from "@/lib/chunk-values";

import { advanceOpenItemDraftBaseRevisions } from "./draft-revision";

type RecordVersion = { key: string; revision: number };

/** Only a record edit needs its current text. A file edit replaces or clears it. */
export async function lockItemsForEdit(
	transaction: DatabaseTransaction,
	keys: readonly string[],
	{ filter, textFor }: { filter?: SQL; textFor?: string },
) {
	const rows = await transaction
		.select({
			...itemMetadataColumns,
			fullTextPDF: textFor === undefined ? itemMetadataColumns.fullTextPDF
				: sql<string | null>`case when ${item.key} = ${textFor} then ${item.fullTextPDF} end`,
		})
		.from(item)
		.where(and(matchesItemKeys(item.key, keys), filter))
		.orderBy(item.key)
		.for("update");
	return new Map(rows.map(row => [row.key, row]));
}

/** Lock all related drafts in the same order. Only the one being published
 * needs its patch back, even when another draft contains a large edit. */
export async function lockItemDrafts(transaction: DatabaseTransaction, keys: string[], readKey?: string) {
	const drafts = await transaction
		.select({
			itemKey: itemDraft.itemKey,
			draftRevision: itemDraft.draftRevision,
			patch: sql<Record<string, unknown>>`case when ${itemDraft.itemKey} = ${readKey ?? null}
				then ${itemDraft.patch} else '{}'::jsonb end`,
		})
		.from(itemDraft)
		.where(matchesItemKeys(itemDraft.itemKey, keys))
		.orderBy(itemDraft.itemKey)
		.for("update");
	return drafts.find(draft => draft.itemKey === readKey);
}

/** The caller has locked these records. Keep edit order for indexing and advance
 * only the drafts that were current when their record changed. */
export async function reviseLockedItems(
	transaction: DatabaseTransaction,
	records: readonly RecordVersion[],
	now: Date,
	removal?: { deleted: 0 | 1; deletedAt: Date | null; withdrawnAt?: Date | null },
) {
	if (!records.length) return [];
	const changes = records.map(({ key, revision }) => ({ key, previousRevision: revision, revision: revision + 1 }));
	const updated = await transaction.update(item)
		.set({ ...removal, revision: sql`${item.revision} + 1`, updatedAt: now })
		.from(sql`unnest(
			${recordKeyArray(changes.map(change => change.key))},
			${sql.param(changes.map(change => change.previousRevision))}::bigint[]
		) as expected(key, previous)`)
		.where(sql`${item.key} = expected.key and ${item.revision} = expected.previous`);
	if (updated.rowCount !== records.length) throw new Error("Locked records did not match the expected revisions");
	await advanceOpenItemDraftBaseRevisions(transaction, changes);
	const revised = changes.map(({ key, revision }) => ({ key, revision }));
	await emitRecordEvents(transaction, "item", revised, removal?.deleted === 1 ? "delete" : "upsert");
	return revised;
}

/** Each revision gets its own search event, in the order of the edit. */
export async function emitRecordEvents(
	transaction: DatabaseTransaction,
	entityType: "item" | "collection",
	rows: readonly RecordVersion[],
	operation: "delete" | "upsert",
) {
	for (const batch of chunkValues(rows, 1_000)) {
		await transaction.execute(sql`
			insert into ${outbox} ("entityType", "entityKey", "operation", "revision")
			select ${entityType}, key, ${operation}, revision
			from unnest(
				${recordKeyArray(batch.map(row => row.key))},
				${sql.param(batch.map(row => row.revision))}::bigint[]
			) with ordinality as changed(key, revision, position)
			order by position
		`);
	}
}
