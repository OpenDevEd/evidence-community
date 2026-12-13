import { itemDraft } from "@opendeved/evidence-library-core";
import { sql } from "drizzle-orm";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { recordKeyArray, uniqueRecordKeys } from "@/db/record-queries";

type Executor = Database | DatabaseTransaction;

/** Carry open drafts across changes to their records without reviving a stale draft. */
export async function advanceOpenItemDraftBaseRevisions(
	executor: Executor,
	changes: readonly { key: string; previousRevision: number; revision: number }[],
) {
	if (!changes.length) return;
	await executor.execute(sql`
		update ${itemDraft} set "baseRevision" = changed.revision
		from unnest(
			${recordKeyArray(uniqueRecordKeys(changes.map(row => row.key)))},
			${sql.param(changes.map(row => row.previousRevision))}::bigint[],
			${sql.param(changes.map(row => row.revision))}::bigint[]
		) as changed(key, previous, revision)
		where ${itemDraft.itemKey} = changed.key
			and ${itemDraft.baseRevision} = changed.previous
	`);
}

export function advanceOpenItemDraftBaseRevision(
	executor: Executor,
	key: string,
	previousRevision: number,
	revision: number,
) {
	return advanceOpenItemDraftBaseRevisions(executor, [{ key, previousRevision, revision }]);
}
