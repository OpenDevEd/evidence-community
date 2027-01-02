-- Every library's PDFs and covers are in R2 now, under the same folder and path they had in Supabase, and Supabase's copies
-- are going away. Point the addresses saved before the move at R2. A path holds no character an address must escape but
-- a colon, which R2's addresses are written with as %3A (`publicUrl` in src/lib/admin/r2-file-storage.ts).
-- `itemSourceValue` keeps what a source sent, with the address of that day: nothing opens a file from there, and the
-- record's next import replaces it.
CREATE TEMP TABLE "movedFile" AS
SELECT key, "parentItem", revision FROM "item"
WHERE url LIKE 'https://ocivvlhqiwtxvnycqnia.supabase.co/storage/v1/object/public/el-public-%'
  OR "PDFCoverPageImage" LIKE 'https://ocivvlhqiwtxvnycqnia.supabase.co/storage/v1/object/public/el-public-%';
--> statement-breakpoint
CREATE FUNCTION pg_temp.in_r2(address text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN address LIKE 'https://ocivvlhqiwtxvnycqnia.supabase.co/storage/v1/object/public/el-public-%'
    THEN 'https://files.openscholar.ai/' || replace(substr(address, 67), ':', '%3A') ELSE address END;
$$;
--> statement-breakpoint
-- The admin's list of records shows whether a record has a file, never its address, so it has nothing to refresh.
ALTER TABLE "item" DISABLE TRIGGER "admin_item_list_item_update_refresh";
--> statement-breakpoint
ALTER TABLE "itemFilePublication" DISABLE TRIGGER "admin_item_list_file_publication_update_refresh";
--> statement-breakpoint
UPDATE "item" SET url = pg_temp.in_r2(url), "PDFCoverPageImage" = pg_temp.in_r2("PDFCoverPageImage")
WHERE key IN (SELECT key FROM "movedFile");
--> statement-breakpoint
UPDATE "itemFilePublication" SET "publicUrl" = pg_temp.in_r2("publicUrl"), "coverPublicUrl" = pg_temp.in_r2("coverPublicUrl")
WHERE "publicUrl" LIKE 'https://ocivvlhqiwtxvnycqnia.supabase.co/%' OR "coverPublicUrl" LIKE 'https://ocivvlhqiwtxvnycqnia.supabase.co/%';
--> statement-breakpoint
ALTER TABLE "item" ENABLE TRIGGER "admin_item_list_item_update_refresh";
--> statement-breakpoint
ALTER TABLE "itemFilePublication" ENABLE TRIGGER "admin_item_list_file_publication_update_refresh";
--> statement-breakpoint
-- A past digest keeps its publications as they were sent, covers included.
UPDATE "notificationEdition" SET cover = pg_temp.in_r2(cover),
  publications = replace(publications::text, 'https://ocivvlhqiwtxvnycqnia.supabase.co/storage/v1/object/public/el-public-', 'https://files.openscholar.ai/el-public-')::jsonb
WHERE cover LIKE 'https://ocivvlhqiwtxvnycqnia.supabase.co/%' OR publications::text LIKE '%https://ocivvlhqiwtxvnycqnia.supabase.co/%';
--> statement-breakpoint
-- The search index and Openscholar's paper pages hold these addresses too. Queue each record for both again, the index as
-- `enqueueItemSearchReprojections` does, without rebuilding it.
INSERT INTO "outbox" AS o ("entityType", "entityKey", operation, revision)
SELECT 'item', key, 'upsert', revision FROM "movedFile" ORDER BY key
ON CONFLICT ("entityType", "entityKey", revision) DO UPDATE SET
  id = DEFAULT, attempts = 0, "lastError" = NULL, "nextAttemptAt" = now(), "processedAt" = NULL, "deadLetteredAt" = NULL,
  "createdAt" = CASE WHEN o."processedAt" IS NULL AND o."sourceSyncRunId" IS NOT NULL THEN o."createdAt" ELSE now() END;
--> statement-breakpoint
UPDATE "topicAssociationDelivery" SET "generation" = "generation" + 1, "payload" = NULL, "attempts" = 0,
  "nextAttemptAt" = now(), "leaseToken" = NULL, "leaseExpiresAt" = NULL, "lastError" = NULL
WHERE "itemKey" IN (SELECT "parentItem" FROM "movedFile");
--> statement-breakpoint
DROP TABLE "movedFile";
