-- Earlier workers can use the new indexes. This restores the previous order.
-- Retry when idle if a lock is busy. Dropping the partial index locks its table too.
DO $$
BEGIN
  LOCK TABLE "itemIdentity", "itemSourceLink", "sourceRecordAlias" IN SHARE MODE NOWAIT;
  CREATE UNIQUE INDEX "itemIdentity_source_first" ON "itemIdentity" ("sourceConnectionKey", "sourceRecordKey");
  CREATE UNIQUE INDEX "itemSourceLink_source_first" ON "itemSourceLink" ("sourceConnectionKey", "sourceRecordKey");
  LOCK TABLE "itemIdentity", "itemSourceLink", "sourceRecordAlias" IN ACCESS EXCLUSIVE MODE NOWAIT;
  ALTER TABLE "itemIdentity"
    DROP CONSTRAINT "itemIdentity_source_record_unique",
    ADD CONSTRAINT "itemIdentity_source_record_unique" UNIQUE USING INDEX "itemIdentity_source_first";
  ALTER TABLE "itemSourceLink"
    DROP CONSTRAINT "itemSourceLink_source_record_unique",
    ADD CONSTRAINT "itemSourceLink_source_record_unique" UNIQUE USING INDEX "itemSourceLink_source_first";
  DROP INDEX IF EXISTS "sourceRecordAlias_repeat_idx";
END $$;
