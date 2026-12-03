-- Rollback for 0115_narrow-projection-trigger-rows. The trigger copies whole changed rows again, as 0045 defined it.
CREATE OR REPLACE FUNCTION trigger_admin_item_list_projection_refresh()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	old_rows jsonb := '[]'::jsonb;
	new_rows jsonb := '[]'::jsonb;
	requested_key text;
	resolved_root text;
BEGIN
	IF TG_ARGV[0] <> '' THEN
		EXECUTE format(
			'SELECT COALESCE(jsonb_agg(to_jsonb(changed)), ''[]''::jsonb) FROM %I changed',
			TG_ARGV[0]
		) INTO old_rows;
	END IF;
	IF TG_ARGV[1] <> '' THEN
		EXECUTE format(
			'SELECT COALESCE(jsonb_agg(to_jsonb(changed)), ''[]''::jsonb) FROM %I changed',
			TG_ARGV[1]
		) INTO new_rows;
	END IF;

	FOR requested_key, resolved_root IN
		WITH changed_rows AS (
			SELECT value AS row
			FROM jsonb_array_elements(old_rows || new_rows)
		), candidates AS (
			SELECT COALESCE(row ->> 'key', row ->> 'itemKey') AS key
			FROM changed_rows
			UNION
			SELECT COALESCE(
				row ->> 'parentItemKey',
				row ->> 'parentItem',
				row -> 'patch' ->> 'parentItem'
			) AS key
			FROM changed_rows
		), roots AS (
			SELECT
				candidates.key AS requested,
				COALESCE(
					CASE
						WHEN d.patch ? 'parentItem' THEN NULLIF(d.patch ->> 'parentItem', '')
						ELSE i."parentItem"
					END,
					candidates.key
				) AS root
			FROM candidates
			LEFT JOIN "item" i ON i.key = candidates.key
			LEFT JOIN "itemDraft" d ON d."itemKey" = candidates.key
			WHERE candidates.key IS NOT NULL AND candidates.key <> ''
		)
		SELECT requested, root
		FROM roots
		ORDER BY root, requested
	LOOP
		PERFORM pg_advisory_xact_lock(
			hashtextextended('adminItemListProjection:' || resolved_root, 0)
		);
		PERFORM refresh_admin_item_list_projection(requested_key);
	END LOOP;
	RETURN NULL;
END;
$$;
