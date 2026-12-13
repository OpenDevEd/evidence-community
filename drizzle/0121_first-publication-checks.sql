CREATE OR REPLACE FUNCTION record_notification_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  published_at timestamptz;
  source_eligible boolean;
BEGIN
  IF COALESCE(NEW."deleted", 0) = 0 AND NEW."parentItem" IS NULL
    AND NEW."itemType" NOT IN ('Attachment', 'Note') THEN
    SELECT CASE source."provider"
      WHEN 'native' THEN true
      WHEN 'zotero' THEN source."syncCursor" ? 'libraryVersion'
        AND (NOT (source."syncCursor" ? 'pending') OR COALESCE((source."syncCursor"->>'libraryVersion')::bigint, 0) > 0)
      ELSE state."lastSuccessAt" IS NOT NULL
    END INTO source_eligible
    FROM "sourceConnection" source
    LEFT JOIN "sourceSyncState" state ON state."sourceConnectionKey" = source."key"
    WHERE source."key" = NEW."sourceConnectionKey";
    published_at := clock_timestamp();
  END IF;
  source_eligible := COALESCE(source_eligible, false);

  -- Insert the whole receipt in one write. Deleted items and children
  -- still reserve their key, with no publication date yet.
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "notificationItem" ("itemKey", "firstPublishedAt", "eligible")
      VALUES (NEW."key", published_at, source_eligible)
      ON CONFLICT DO NOTHING;
    IF FOUND THEN RETURN NEW; END IF;
  END IF;

  -- A key can return after its item was removed. Keep a previous first
  -- publication, including an ineligible one from the initial import.
  IF published_at IS NOT NULL THEN
    UPDATE "notificationItem" SET "firstPublishedAt" = published_at, "eligible" = source_eligible
      WHERE "itemKey" = NEW."key" AND "firstPublishedAt" IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Only changes to the key or the publication test above can give an
-- existing item a first publication. Skip the trigger on ordinary edits.
CREATE OR REPLACE TRIGGER record_notification_publication AFTER INSERT ON "item"
FOR EACH ROW EXECUTE FUNCTION record_notification_publication();
--> statement-breakpoint
CREATE TRIGGER record_notification_publication_update AFTER UPDATE ON "item"
FOR EACH ROW WHEN (
  OLD."key" IS DISTINCT FROM NEW."key"
  OR OLD."deleted" IS DISTINCT FROM NEW."deleted"
  OR OLD."parentItem" IS DISTINCT FROM NEW."parentItem"
  OR OLD."itemType" IS DISTINCT FROM NEW."itemType"
) EXECUTE FUNCTION record_notification_publication();
