-- A statement can move or remove many attachments of one record. Each parent
-- needs one refresh from the final state. The trigger and single-record entry
-- points all resolve and lock the affected records in refresh_record_rows.
CREATE OR REPLACE FUNCTION refresh_admin_item_list_rows(requested_keys varchar[], root_keys varchar[])
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
	WITH record AS (
		SELECT
			requested.key,
			i.key AS published_key,
			i."itemType" AS published_item_type,
			i.title AS published_title,
			i.creators AS published_creators,
			i.date AS published_date,
			i."sourceConnectionKey" AS published_source,
			i.revision AS published_revision,
			i.deleted AS published_deleted,
			i."parentItem" AS published_parent,
			i."dateAdded" AS published_date_added,
			i."updatedAt" AS published_updated_at,
			d."itemKey" AS draft_key,
			d.patch AS draft_patch,
			d."sourceConnectionKey" AS draft_source,
			d."createdAt" AS draft_created_at,
			d."updatedAt" AS draft_updated_at
		FROM unnest(root_keys) AS requested(key)
		LEFT JOIN "item" i ON i.key = requested.key
		LEFT JOIN "itemDraft" d ON d."itemKey" = requested.key
	), effective AS (
		SELECT
			record.*,
			CASE
				WHEN record.draft_patch ? 'itemType' THEN COALESCE(NULLIF(record.draft_patch ->> 'itemType', ''), 'Document')
				ELSE COALESCE(record.published_item_type::text, 'Document')
			END AS item_type,
			CASE
				WHEN record.draft_patch ? 'title' THEN COALESCE(NULLIF(btrim(record.draft_patch ->> 'title'), ''), 'Untitled')
				ELSE COALESCE(NULLIF(btrim(record.published_title), ''), 'Untitled')
			END AS title,
			CASE
				WHEN record.draft_patch ? 'creators' THEN
					CASE WHEN jsonb_typeof(record.draft_patch -> 'creators') = 'array' THEN record.draft_patch -> 'creators' ELSE '[]'::jsonb END
				WHEN jsonb_typeof(record.published_creators) = 'array' THEN record.published_creators
				ELSE '[]'::jsonb
			END AS creators,
			CASE
				WHEN record.draft_patch ? 'date' THEN NULLIF(record.draft_patch ->> 'date', '')
				ELSE record.published_date
			END AS item_date
		FROM record
	), projected AS (
		SELECT
			effective.*,
			COALESCE((
				SELECT array_agg(DISTINCT creator_name ORDER BY creator_name)
				FROM (
					SELECT NULLIF(btrim(COALESCE(
						creator ->> 'name',
						concat_ws(' ', creator ->> 'firstName', creator ->> 'lastName')
					)), '') AS creator_name
					FROM jsonb_array_elements(effective.creators) creator
				) names
				WHERE creator_name IS NOT NULL
			), ARRAY[]::text[]) AS creator_names,
			CASE
				WHEN effective.item_date ~ '(1[0-9]{3}|2[0-9]{3})'
					THEN substring(effective.item_date from '(1[0-9]{3}|2[0-9]{3})')::integer
				ELSE NULL
			END AS item_year,
			CASE
				WHEN effective.draft_key IS NOT NULL AND effective.draft_patch ? 'collections' THEN COALESCE((
					SELECT array_agg(DISTINCT value ORDER BY value)
					FROM jsonb_array_elements_text(
						CASE WHEN jsonb_typeof(effective.draft_patch -> 'collections') = 'array'
							THEN effective.draft_patch -> 'collections' ELSE '[]'::jsonb END
					) value
				), ARRAY[]::text[])
				ELSE COALESCE((
					SELECT array_agg(membership."collectionKey" ORDER BY membership."collectionKey")
					FROM "itemToCollection" membership
					WHERE membership."itemKey" = effective.key
				), ARRAY[]::text[])
			END AS collection_keys,
			CASE
				WHEN effective.draft_key IS NOT NULL AND effective.draft_patch ? 'tags' THEN COALESCE((
					SELECT array_agg(DISTINCT value ORDER BY value)
					FROM jsonb_array_elements_text(
						CASE WHEN jsonb_typeof(effective.draft_patch -> 'tags') = 'array'
							THEN effective.draft_patch -> 'tags' ELSE '[]'::jsonb END
					) value
				), ARRAY[]::text[])
				ELSE COALESCE((
					SELECT array_agg(membership."tagName" ORDER BY membership."tagName")
					FROM "itemToTag" membership
					WHERE membership."itemKey" = effective.key
				), ARRAY[]::text[])
			END AS tag_names,
			CASE
				WHEN EXISTS (
					SELECT 1 FROM "itemFilePublication" file
					JOIN "item" attachment ON attachment.key = file."itemKey"
					WHERE file."parentItemKey" = effective.key AND attachment.deleted = 0
				) THEN 'published'
				WHEN EXISTS (
					SELECT 1 FROM "item" attachment
					WHERE attachment."parentItem" = effective.key
						AND attachment."itemType" = 'Attachment'
						AND attachment.deleted = 0
						AND lower(attachment."contentType") = 'application/pdf'
						AND NULLIF(attachment.url, '') IS NOT NULL
				) THEN 'published'
				WHEN EXISTS (SELECT 1 FROM "itemFileDraft" file WHERE file."parentItemKey" = effective.key AND file."readyAt" IS NOT NULL) THEN 'staged'
				WHEN EXISTS (SELECT 1 FROM "itemFileDraft" file WHERE file."parentItemKey" = effective.key) THEN 'processing'
				WHEN EXISTS (
					SELECT 1 FROM "itemSourceFileChoice" choice
					JOIN "item" attachment ON attachment.key = choice."itemKey"
					WHERE attachment."parentItem" = effective.key AND choice.pending = 'publish'
				) THEN 'staged'
				WHEN EXISTS (
					SELECT 1 FROM "itemSourceFileChoice" choice
					JOIN "item" attachment ON attachment.key = choice."itemKey"
					WHERE attachment."parentItem" = effective.key AND NOT choice.applied
				) THEN 'processing'
				WHEN EXISTS (
					SELECT 1 FROM "item" attachment
					WHERE attachment."parentItem" = effective.key
						AND attachment."itemType" = 'Attachment'
						AND attachment.deleted = 0
						AND lower(attachment."contentType") = 'application/pdf'
						AND attachment."linkMode" IN ('imported_file', 'imported_url')
				) THEN 'unpublished'
				ELSE 'none'
			END AS file_state,
			COALESCE(
				(SELECT max(file."pageCount") FROM "itemFilePublication" file WHERE file."parentItemKey" = effective.key),
				(SELECT max(file."pageCount") FROM "itemFileDraft" file WHERE file."parentItemKey" = effective.key)
			) AS page_count
		FROM effective
	), visible AS (
		SELECT
			projected.key,
			projected.item_type,
			projected.title,
			left(lower(projected.title), 512),
			projected.creators,
			projected.creator_names,
			projected.item_date,
			projected.item_year,
			COALESCE(projected.draft_source, projected.published_source),
			COALESCE(projected.published_revision, 0),
			CASE
				WHEN projected.published_deleted = 1 THEN 'deleted'
				WHEN projected.published_key IS NULL THEN 'draft'
				WHEN projected.draft_key IS NOT NULL THEN 'edited'
				ELSE 'published'
			END,
			projected.file_state,
			date_trunc('milliseconds', GREATEST(
				COALESCE(projected.draft_updated_at, '-infinity'::timestamptz),
				COALESCE(projected.published_updated_at, '-infinity'::timestamptz)
			)),
			COALESCE(
				projected.published_date_added AT TIME ZONE 'UTC',
				projected.draft_created_at
			),
			projected.collection_keys,
			projected.tag_names,
			projected.page_count,
			concat_ws(' ',
				projected.key,
				projected.title,
				projected.item_date,
				array_to_string(projected.creator_names, ' '),
				array_to_string(projected.tag_names, ' ')
			)
		FROM projected
		WHERE (projected.published_key IS NOT NULL OR projected.draft_key IS NOT NULL)
			AND (
				CASE
					WHEN projected.draft_patch ? 'parentItem' THEN NULLIF(projected.draft_patch ->> 'parentItem', '')
					ELSE projected.published_parent
				END
			) IS NULL
	), removed AS (
		-- Remove only missing records and keys that became children. EXCEPT
		-- avoids comparing every requested key with every visible row.
		DELETE FROM "adminItemListProjection" p
		WHERE p.key IN (
			SELECT unnest(requested_keys || root_keys)
			EXCEPT SELECT key FROM visible
		)
	)
	INSERT INTO "adminItemListProjection" AS current_row (
		key, "itemType", title, "titleSort", creators, "creatorNames", date, year,
		"sourceConnectionKey", revision, state, "fileState", "updatedAt", "dateAdded",
		collections, tags, "pageCount", "searchText"
	)
	SELECT * FROM visible
	ON CONFLICT (key) DO UPDATE SET
		"itemType" = EXCLUDED."itemType",
		title = EXCLUDED.title,
		"titleSort" = EXCLUDED."titleSort",
		creators = EXCLUDED.creators,
		"creatorNames" = EXCLUDED."creatorNames",
		date = EXCLUDED.date,
		year = EXCLUDED.year,
		"sourceConnectionKey" = EXCLUDED."sourceConnectionKey",
		revision = EXCLUDED.revision,
		state = EXCLUDED.state,
		"fileState" = EXCLUDED."fileState",
		"updatedAt" = EXCLUDED."updatedAt",
		"dateAdded" = EXCLUDED."dateAdded",
		collections = EXCLUDED.collections,
		tags = EXCLUDED.tags,
		"pageCount" = EXCLUDED."pageCount",
		"searchText" = EXCLUDED."searchText"
	WHERE current_row.* IS DISTINCT FROM EXCLUDED.*;
END;
$$;--> statement-breakpoint

-- Keep matching affiliations and their search index entries.
CREATE OR REPLACE FUNCTION refresh_record_institution_rows(requested_keys varchar[], root_keys varchar[])
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
	WITH expected(key, name, source) AS (
		SELECT
			i.key,
			btrim(institution_name),
			'record'
		FROM "item" i
		CROSS JOIN LATERAL regexp_split_to_table(COALESCE(i.publisher, ''), E'\\|') AS institution_name
		WHERE i.key = ANY(root_keys)
			AND i.deleted = 0
			AND (i."parentItem" IS NULL OR i."parentItem" = '')
			-- Keep this set aligned with the Zotero schema mapping used by
			-- recordInstitution in src/lib/publication/record-adapter.ts.
			AND i."itemType" IN ('Manuscript', 'Report', 'Thesis')
			AND btrim(institution_name) <> ''
		UNION ALL
		SELECT
			i.key,
			btrim(affiliation ->> 'display_name'),
			'author'
		FROM "item" i
		CROSS JOIN LATERAL jsonb_array_elements(
			CASE WHEN jsonb_typeof(i.creators) = 'array' THEN i.creators ELSE '[]'::jsonb END
		) AS creator
		CROSS JOIN LATERAL jsonb_array_elements(
			CASE WHEN jsonb_typeof(creator -> 'institutions') = 'array'
				THEN creator -> 'institutions' ELSE '[]'::jsonb END
		) AS affiliation
		WHERE i.key = ANY(root_keys)
			AND i.deleted = 0
			AND (i."parentItem" IS NULL OR i."parentItem" = '')
			AND btrim(COALESCE(affiliation ->> 'display_name', '')) <> ''
	), removed AS (
		DELETE FROM "itemInstitution" i
		WHERE i."itemKey" = ANY(requested_keys || root_keys)
			AND NOT EXISTS (
				SELECT 1 FROM expected e
				WHERE e.key = i."itemKey" AND e.name = i."institutionName" AND e.source = i.source
			)
	)
	INSERT INTO "itemInstitution" ("itemKey", "institutionName", "source")
	SELECT key, name, source FROM expected
	ON CONFLICT DO NOTHING;
END;
$$;--> statement-breakpoint

-- On PostgreSQL 17 a custom plan for 200 records scanned all 18,000 drafts
-- three times and compiled the affiliation query with JIT. The generic plan
-- used indexed lookups. The setting ends when this function returns.
CREATE OR REPLACE FUNCTION refresh_record_rows(
	requested_keys varchar[],
	former_roots varchar[] DEFAULT '{}',
	refresh_list boolean DEFAULT true,
	refresh_affiliations boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SET plan_cache_mode = force_generic_plan
AS $$
DECLARE
	list_keys varchar[];
	published_keys varchar[];
	lock_keys varchar[];
	held_keys varchar[];
BEGIN
	IF coalesce(cardinality(requested_keys), 0) = 0 THEN RETURN; END IF;

	-- The list follows a draft move immediately. Affiliations still belong
	-- to the published parent. Lock both before reading either projection,
	-- and recheck the parents if we waited for an editor to commit.
	LOOP
		SELECT
			array_agg(DISTINCT COALESCE(
				CASE
					WHEN d.patch ? 'parentItem' THEN NULLIF(d.patch ->> 'parentItem', '')
					ELSE i."parentItem"
				END,
				requested.key
			)::varchar(8)),
			array_agg(DISTINCT COALESCE(NULLIF(i."parentItem", ''), requested.key))
		INTO list_keys, published_keys
		FROM unnest(requested_keys) AS requested(key)
		LEFT JOIN "item" i ON i.key = requested.key
		LEFT JOIN "itemDraft" d ON d."itemKey" = requested.key;

		SELECT array_agg(DISTINCT key ORDER BY key) INTO lock_keys
		FROM unnest(former_roots || list_keys || published_keys) AS affected(key);
		EXIT WHEN lock_keys = held_keys;
		PERFORM pg_advisory_xact_lock(hashtextextended('adminItemListProjection:' || key, 0))
		FROM unnest(lock_keys) AS affected(key) ORDER BY key;
		held_keys := lock_keys;
	END LOOP;

	IF refresh_list THEN
		PERFORM refresh_admin_item_list_rows(requested_keys, list_keys);
	END IF;
	IF refresh_affiliations THEN
		PERFORM refresh_record_institution_rows(requested_keys, published_keys);
	END IF;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION refresh_admin_item_list_projection_core(requested_key text)
RETURNS void LANGUAGE sql AS $$
	SELECT refresh_record_rows(ARRAY[requested_key::varchar(8)], refresh_affiliations => false)
	WHERE NULLIF(requested_key, '') IS NOT NULL;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION refresh_record_institution_projection(requested_key text)
RETURNS void LANGUAGE sql AS $$
	SELECT refresh_record_rows(ARRAY[requested_key::varchar(8)], refresh_list => false)
	WHERE NULLIF(requested_key, '') IS NOT NULL;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION refresh_admin_item_list_projection(requested_key text)
RETURNS void LANGUAGE sql AS $$
	SELECT refresh_record_rows(ARRAY[requested_key::varchar(8)])
	WHERE NULLIF(requested_key, '') IS NOT NULL;
$$;--> statement-breakpoint

-- Use only named columns. Converting a whole transition row to JSON can
-- leave PostgreSQL 17 waiting on itself (see 0115). Draft patches can also
-- contain long abstracts. The only field we need from a patch is the parent.
CREATE OR REPLACE FUNCTION trigger_admin_item_list_projection_refresh()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	key_expression text;
	changes text;
	requested_keys varchar[];
	former_roots varchar[];
BEGIN
	-- Include any parent columns here when adding this trigger to another table.
	CASE TG_TABLE_NAME
		WHEN 'item' THEN key_expression := 'unnest(ARRAY[key, "parentItem"])';
		WHEN 'itemDraft' THEN key_expression := 'unnest(ARRAY["itemKey", patch ->> ''parentItem''])';
		WHEN 'itemFileDraft', 'itemFilePublication' THEN key_expression := 'unnest(ARRAY["itemKey", "parentItemKey"])';
		ELSE key_expression := '"itemKey"';
	END CASE;

	SELECT string_agg(format('SELECT %s AS key FROM %I', key_expression, relation), ' UNION ALL ')
	INTO changes
	FROM unnest(TG_ARGV) AS input(relation)
	WHERE relation <> '';

	EXECUTE format($query$
		SELECT array_agg(DISTINCT key::varchar(8))
		FROM (%s) changed WHERE key <> ''
	$query$, changes)
	INTO requested_keys;

	IF requested_keys IS NOT NULL THEN
		-- A former root can become a child in this statement. Keep its lock
		-- while removing its old entry, without locking every sibling.
		IF TG_ARGV[0] <> '' AND TG_TABLE_NAME = 'item' THEN
			EXECUTE format('SELECT array_agg(key) FROM %I WHERE "parentItem" IS NULL', TG_ARGV[0])
			INTO former_roots;
		ELSIF TG_ARGV[0] <> '' AND TG_TABLE_NAME = 'itemDraft' THEN
			EXECUTE format($query$
				SELECT array_agg("itemKey") FROM %I
				WHERE patch ? 'parentItem' AND NULLIF(patch ->> 'parentItem', '') IS NULL
			$query$, TG_ARGV[0]) INTO former_roots;
		END IF;
		PERFORM refresh_record_rows(requested_keys, former_roots);
	END IF;
	RETURN NULL;
END;
$$;
