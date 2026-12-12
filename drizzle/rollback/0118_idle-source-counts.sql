-- Stop workers using the idle report cache before removing their triggers.
DO $$
DECLARE watched text;
BEGIN
  FOREACH watched IN ARRAY ARRAY['itemReading', 'itemGrade', 'sourceScreening', 'item', 'itemToTag', 'itemSourceLink', 'itemFilePublication'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS source_counts_changed ON %I', watched);
  END LOOP;
END;
$$;
--> statement-breakpoint
DROP FUNCTION IF EXISTS notify_source_counts_changed();
