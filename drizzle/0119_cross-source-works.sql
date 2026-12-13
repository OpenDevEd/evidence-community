-- Resolve a work across sources. Sources are retired in place, so itemIdentity
-- needs no index by source alone. A hard source delete would scan that table.
-- Avoid a deadlock with an import that reads identities before writing links.
-- If either lock step would wait, roll back. The indexer retries on restart.
-- Reads can run during the builds. Writes wait for the transaction (about
-- 0.15–0.21 s in psql on 320,000 idle local records, longer under load).
-- Keep the locks for the whole change even when psql runs the file directly.
DO $$
BEGIN
  LOCK TABLE "itemIdentity", "itemSourceLink", "sourceRecordAlias" IN SHARE MODE NOWAIT;
  CREATE UNIQUE INDEX "itemIdentity_work_first" ON "itemIdentity" ("sourceRecordKey", "sourceConnectionKey");
  CREATE UNIQUE INDEX "itemSourceLink_work_first" ON "itemSourceLink" ("sourceRecordKey", "sourceConnectionKey");
  -- openAlexItemKeys looks up only repeats, never the many ordinary URI aliases.
  CREATE INDEX "sourceRecordAlias_repeat_idx" ON "sourceRecordAlias" ("aliasKey") WHERE kind = 'duplicate-of';
  LOCK TABLE "itemIdentity", "itemSourceLink" IN ACCESS EXCLUSIVE MODE NOWAIT;
  ALTER TABLE "itemIdentity"
    DROP CONSTRAINT "itemIdentity_source_record_unique",
    ADD CONSTRAINT "itemIdentity_source_record_unique" UNIQUE USING INDEX "itemIdentity_work_first";
  ALTER TABLE "itemSourceLink"
    DROP CONSTRAINT "itemSourceLink_source_record_unique",
    ADD CONSTRAINT "itemSourceLink_source_record_unique" UNIQUE USING INDEX "itemSourceLink_work_first";
END $$;
