-- Resolve a work across sources. Sources are retired in place, so itemIdentity
-- needs no index by source alone. A hard source delete would scan that table.
-- Avoid a deadlock with an import that reads identities before writing links.
-- If either lock step would wait, roll back. The indexer retries on restart.
-- Reads can run during the builds. Writes wait for the transaction, about
-- 0.13–0.5 s on 320,000 local records depending on the migration client.
LOCK TABLE "itemIdentity", "itemSourceLink", "sourceRecordAlias" IN SHARE MODE NOWAIT;
--> statement-breakpoint
CREATE UNIQUE INDEX "itemIdentity_work_first" ON "itemIdentity" ("sourceRecordKey", "sourceConnectionKey");
--> statement-breakpoint
CREATE UNIQUE INDEX "itemSourceLink_work_first" ON "itemSourceLink" ("sourceRecordKey", "sourceConnectionKey");
--> statement-breakpoint
-- openAlexItemKeys looks up only repeats, never the many ordinary URI aliases.
CREATE INDEX "sourceRecordAlias_repeat_idx" ON "sourceRecordAlias" ("aliasKey") WHERE kind = 'duplicate-of';
--> statement-breakpoint
LOCK TABLE "itemIdentity", "itemSourceLink" IN ACCESS EXCLUSIVE MODE NOWAIT;
--> statement-breakpoint
ALTER TABLE "itemIdentity"
  DROP CONSTRAINT "itemIdentity_source_record_unique",
  ADD CONSTRAINT "itemIdentity_source_record_unique" UNIQUE USING INDEX "itemIdentity_work_first";
--> statement-breakpoint
ALTER TABLE "itemSourceLink"
  DROP CONSTRAINT "itemSourceLink_source_record_unique",
  ADD CONSTRAINT "itemSourceLink_source_record_unique" UNIQUE USING INDEX "itemSourceLink_work_first";
