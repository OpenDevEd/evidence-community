-- Restore the trigger and its function from 0075. Existing publication times and eligibility stay intact.
BEGIN;
DROP TRIGGER IF EXISTS record_notification_publication_update ON "item";
CREATE OR REPLACE TRIGGER record_notification_publication AFTER INSERT OR UPDATE ON "item"
FOR EACH ROW EXECUTE FUNCTION record_notification_publication();
CREATE OR REPLACE FUNCTION record_notification_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_eligible boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "notificationItem" ("itemKey") VALUES (NEW."key") ON CONFLICT DO NOTHING;
  END IF;
  IF COALESCE(NEW."deleted", 0) <> 0 OR NEW."parentItem" IS NOT NULL
    OR NEW."itemType" IN ('Attachment', 'Note') THEN RETURN NEW;
  END IF;
  SELECT CASE source."provider"
    WHEN 'native' THEN true
    WHEN 'zotero' THEN source."syncCursor" ? 'libraryVersion'
      AND (NOT (source."syncCursor" ? 'pending') OR COALESCE((source."syncCursor"->>'libraryVersion')::bigint, 0) > 0)
    ELSE state."lastSuccessAt" IS NOT NULL
  END INTO source_eligible
  FROM "sourceConnection" source
  LEFT JOIN "sourceSyncState" state ON state."sourceConnectionKey" = source."key"
  WHERE source."key" = NEW."sourceConnectionKey";
  UPDATE "notificationItem" SET "firstPublishedAt" = clock_timestamp(), "eligible" = COALESCE(source_eligible, false)
    WHERE "itemKey" = NEW."key" AND "firstPublishedAt" IS NULL;
  RETURN NEW;
END;
$$;
COMMIT;
