import { asc, eq, exists, sql } from "drizzle-orm";
import { integer, pgTable, varchar } from "drizzle-orm/pg-core";
import type { DatabaseTransaction } from "@/db/database-schema";
import { item } from "@/db/schema/tables/item";
import { itemLink } from "@/db/schema/tables/itemLink";
import { publicParentVisibility } from "@/lib/public-item-visibility";

import type { Database } from "@/db";
import { sourceConnection } from "@/db/schema/source";
import { itemCitationMetric } from "@/db/schema/tables/itemCitationMetric";
import { sourceDisplayLabel } from "@/lib/admin/source-label";

const LIBRARY_CITATION_MEASURE_KEY = "library";

export type CitationMeasure =
	| { kind: "library"; key: typeof LIBRARY_CITATION_MEASURE_KEY }
	| { kind: "source"; key: string; sourceConnectionKey: string };

export type CitationMeasureOption = {
	key: string;
	kind: CitationMeasure["kind"];
	sourceLabel?: string;
};

// A connection-local relation for one statistics calculation. Never part of a library's stored schema.
export const counted = pgTable("counted_publication", {
	key: varchar("key", { length: 8 }).notNull(),
	year: integer("year"),
	citations: integer("citations").notNull(),
	creators: integer("creators").notNull(),
});

export type CountedLibrary = { tx: DatabaseTransaction };

// Different citation measures have different cache keys but share the web
// pool. Queue their long transactions before checking out a connection. Leave
// the other two connections for readers, even across Next.js route bundles.
const shared = globalThis as typeof globalThis & { __citationReads?: WeakMap<Database, Promise<void>> };
const reads = shared.__citationReads ??= new WeakMap<Database, Promise<void>>();

/**
 * Count citations once, before expanding a paper to its authors, institutions and topics.
 * Only public papers can cite or be cited within the library. A source's own metric may
 * include citations outside the library and is used exactly as supplied.
 */
export function withCitationCounts<T>(
	db: Database,
	measure: CitationMeasure,
	hiddenTags: readonly string[],
	read: (library: CountedLibrary) => Promise<T>,
): Promise<T> {
	const previous = reads.get(db) ?? Promise.resolve();
	const result = previous.then(() => db.transaction(async (tx) => {
		// A blocked refresh must let the next measure through. Keep stricter
		// database limits and leave the pooled connection unchanged afterwards.
		await tx.execute(sql`SELECT set_config(name, cap, true)
			FROM (VALUES ('lock_timeout', '5s'), ('statement_timeout', '2min')) AS limits(name, cap)
			WHERE current_setting(name) = '0' OR current_setting(name)::interval > cap::interval`);

		const counts = measure.kind === "source"
			? sql`SELECT ${itemCitationMetric.itemKey} AS key, ${itemCitationMetric.citedByCount} AS citations
				FROM ${itemCitationMetric} WHERE ${itemCitationMetric.sourceConnectionKey} = ${measure.sourceConnectionKey}`
			: sql`SELECT ${itemLink.toKey} AS key, count(DISTINCT ${itemLink.fromKey})::int AS citations
				FROM ${itemLink} JOIN visible ON visible.key = ${itemLink.fromKey}
				WHERE ${itemLink.kind} = 'cites' GROUP BY ${itemLink.toKey}`;

		// A stored date may be a label or an impossible calendar date. Only read its leading year.
		const year = sql`case when ${item.date} ~ '^[0-9]{4}' then substring(${item.date} from 1 for 4)::int end`;
		await tx.execute(sql`CREATE TEMP TABLE ${counted} ON COMMIT DROP AS
			WITH visible AS (
				SELECT ${item.key}, ${year} AS year, coalesce(jsonb_array_length(${item.creators}), 0) AS creators
				FROM ${item} WHERE ${publicParentVisibility(tx, hiddenTags)}
			)
			SELECT visible.key, visible.year, visible.creators, coalesce(totals.citations, 0) AS citations
			FROM visible LEFT JOIN (${counts}) totals ON totals.key = visible.key`);
		await tx.execute(sql`ANALYZE ${counted}`);
		return read({ tx });
	}, { isolationLevel: "repeatable read" }));
	// Return this caller's failure, but do not pass it on to the next caller.
	reads.set(db, result.then(() => undefined, () => undefined));
	return result;
}

export async function resolveCitationMeasure(
	db: Database,
	requestedKey: string | undefined,
): Promise<{
	measure: CitationMeasure;
	options: CitationMeasureOption[];
}> {
	const rows = await db
		.select({
			key: sourceConnection.key,
			provider: sourceConnection.provider,
			displayName: sourceConnection.displayName,
			externalScopeKey: sourceConnection.externalScopeKey,
		})
		.from(sourceConnection)
		.where(exists(db.select({ key: itemCitationMetric.itemKey }).from(itemCitationMetric)
			.where(eq(sourceConnection.key, itemCitationMetric.sourceConnectionKey))))
		.orderBy(asc(sourceConnection.provider), asc(sourceConnection.key));

	const options: CitationMeasureOption[] = [
		{ key: LIBRARY_CITATION_MEASURE_KEY, kind: "library" },
		...rows.map((row) => ({
			key: `source:${row.key}`,
			kind: "source" as const,
			sourceLabel: sourceDisplayLabel(row),
		})),
	];
	const selected = options.find((option) => option.key === requestedKey);
	if (!selected || selected.kind === "library") {
		return {
			measure: { kind: "library", key: LIBRARY_CITATION_MEASURE_KEY },
			options,
		};
	}
	return {
		measure: {
			kind: "source",
			key: selected.key,
			sourceConnectionKey: selected.key.slice("source:".length),
		},
		options,
	};
}
