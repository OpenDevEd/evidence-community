import { sql } from "drizzle-orm";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { recordKeyArray } from "@/db/record-queries";
import { sourceFileCleanup } from "@/db/schema/source";
import { chunkValues } from "@/lib/chunk-values";

type FilePath = { sourceConnectionKey: string; objectPath: string };

/** Reserve new uploads for cleanup or retry obsolete files. A shared cover may
 * occur more than once, but each source and path gets one fresh retry budget. */
export async function queueSourceFileCleanup(
	executor: Database | DatabaseTransaction,
	paths: readonly FilePath[],
	now: Date,
) {
	if (!paths.length) return;
	const unique = new Map(paths.map(file => [`${file.sourceConnectionKey}\0${file.objectPath}`, file]));
	for (const batch of chunkValues([...unique.values()], 1_000)) {
		await executor.execute(sql`
			insert into ${sourceFileCleanup} ("sourceConnectionKey", "objectPath", "updatedAt")
			select source, path, ${now} from unnest(
				${recordKeyArray(batch.map(file => file.sourceConnectionKey))},
				${recordKeyArray(batch.map(file => file.objectPath))}
			) as files(source, path)
			on conflict ("sourceConnectionKey", "objectPath") do update
			set attempts = 0, "deadLetteredAt" = null, "lastError" = null, "updatedAt" = excluded."updatedAt"
		`);
	}
}
