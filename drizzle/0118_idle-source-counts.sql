-- The source worker listens for changes between idle reports. 0106 already
-- announces changes to item, itemToTag, itemSourceLink and itemFilePublication.
-- The admin doesn't need these reading notices. Use a separate channel.
CREATE FUNCTION notify_source_counts_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('source_counts_changed', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE watched text;
BEGIN
  FOREACH watched IN ARRAY ARRAY['itemReading', 'itemGrade', 'sourceScreening'] LOOP
    EXECUTE format('CREATE TRIGGER source_counts_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION notify_source_counts_changed()', watched);
  END LOOP;
  FOREACH watched IN ARRAY ARRAY['item', 'itemToTag', 'itemSourceLink', 'itemFilePublication'] LOOP
    EXECUTE format('CREATE TRIGGER source_counts_changed AFTER TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION notify_source_counts_changed()', watched);
  END LOOP;
END;
$$;
