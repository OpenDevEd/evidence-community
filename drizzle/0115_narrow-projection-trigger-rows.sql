-- The admin records list trigger copies only the columns it reads from each changed row.
-- `to_jsonb(changed)` over a transition table makes Postgres describe a new unnamed row type, and for "item" that row
-- has over 100 columns. A connection that once ran a parallel query records such a type in shared memory. On Postgres
-- 17, if that write fails because the server is out of shared memory, Postgres frees the description while still
-- holding the lock the free needs, and the connection waits on itself forever (wait event PerSessionDSA). ECCAR's
-- source sync froze this way on 2026-11-29 and blocked its admin until the server restarted.
-- jsonb_build_object over named columns makes no row type, and gives the same JSON for the keys read below.
CREATE OR REPLACE FUNCTION trigger_admin_item_list_projection_refresh()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	old_rows jsonb := '[]'::jsonb;
	new_rows jsonb := '[]'::jsonb;
	read_columns text;
	requested_key text;
	resolved_root text;
BEGIN
	SELECT 'jsonb_build_object(' || string_agg(format('%L, changed.%I', attname, attname), ', ' ORDER BY attnum) || ')'
	INTO read_columns
	FROM pg_attribute
	WHERE attrelid = TG_RELID
		AND attnum > 0
		AND NOT attisdropped
		AND attname IN ('key', 'itemKey', 'parentItemKey', 'parentItem', 'patch');

	IF TG_ARGV[0] <> '' THEN
		EXECUTE format(
			'SELECT COALESCE(jsonb_agg(%s), ''[]''::jsonb) FROM %I changed',
			read_columns,
			TG_ARGV[0]
		) INTO old_rows;
	END IF;
	IF TG_ARGV[1] <> '' THEN
		EXECUTE format(
			'SELECT COALESCE(jsonb_agg(%s), ''[]''::jsonb) FROM %I changed',
			read_columns,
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
