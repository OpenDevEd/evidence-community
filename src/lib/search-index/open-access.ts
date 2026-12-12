import { and, eq, inArray, isNotNull, ne, not, sql } from "drizzle-orm";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { itemSourceLink, sourceConnection, sourceSnapshot } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { itemOpenAccessLookup } from "@/db/schema/tables/itemOpenAccessLookup";
import { resolvePublicDoi } from "@/lib/publication/publication-identifier-summary";
import { OPENALEX_WORK_PROVIDERS } from "@/lib/source-providers";
import { matchesItemKeys, prepareSingleRecord } from "@/lib/public-item-visibility";

/** SQL that is true when a record has a copy of its OpenAlex work that still counts: its search still finds it. */
export const hasCurrentOpenAlexWork = (itemKey: unknown) => sql`EXISTS (
	SELECT 1 FROM "sourceSnapshot" s
	JOIN "itemSourceLink" link ON link."itemKey" = s."itemKey" AND link."sourceConnectionKey" = s."sourceConnectionKey"
	JOIN "sourceConnection" c ON c.key = s."sourceConnectionKey"
	WHERE s."itemKey" = ${itemKey} AND NOT link."remoteDeleted" AND c.status <> 'removed'
		AND c.provider IN (${sql.join(OPENALEX_WORK_PROVIDERS.map((provider) => sql`${provider}`), sql`, `)}))`;

/**
 * Reads whether records are open access as readers see them: an editor's choice, else what OpenAlex says
 * ({@link readSourceOpenAccess}). Every caller gets the choice, so a change OpenAlex makes under it changes nothing.
 */
export async function readOpenAccess(
	database: Pick<Database | DatabaseTransaction, "select">,
	input: readonly string[] | { records: readonly Pick<typeof item.$inferSelect, "key" | "openAccess">[] },
): Promise<(key: string, doi: string | null) => boolean | null> {
	const keys = "records" in input ? input.records.map(row => row.key) : input;
	if (keys.length === 0) return () => null;
	const [fromSources, choices] = await Promise.all([
		readSourceOpenAccess(database, keys),
		"records" in input ? input.records : database
			.select({ key: item.key, openAccess: item.openAccess })
			.from(item)
			.where(and(matchesItemKeys(item.key, keys), isNotNull(item.openAccess)))
			.prepare("record_access_choices").execute(),
	]);
	const choiceOf = new Map(choices.map((row) => [row.key, row.openAccess]));
	return (key, doi) => choiceOf.get(key) ?? fromSources(key, doi);
}

/**
 * What OpenAlex says about records: the `is_oa` of the newest copy of the record's OpenAlex work that its search still
 * finds, else OpenAlex's answer for the DOI the record shows, else null.
 */
async function readSourceOpenAccess(
	database: Pick<Database | DatabaseTransaction, "select">,
	keys: readonly string[],
): Promise<(key: string, doi?: string | null) => boolean | null> {
	const [works, lookups] = await Promise.all([
		prepareSingleRecord(keys, "record_access_works", database
			.select({
				itemKey: sourceSnapshot.itemKey,
				// Overlapping OpenAlex searches each keep a copy of the work: the latest OpenAlex version is current.
				isOpenAccess: sql<boolean>`(array_agg((${sourceSnapshot.payload} #>> '{open_access,is_oa}')::boolean ORDER BY ${sourceSnapshot.remoteVersion} DESC NULLS LAST, ${sourceSnapshot.fetchedAt} DESC, ${sourceSnapshot.sourceConnectionKey}))[1]`,
			})
			.from(sourceSnapshot)
			.innerJoin(
				itemSourceLink,
				and(
					eq(itemSourceLink.itemKey, sourceSnapshot.itemKey),
					eq(itemSourceLink.sourceConnectionKey, sourceSnapshot.sourceConnectionKey),
				),
			)
			.innerJoin(sourceConnection, eq(sourceConnection.key, sourceSnapshot.sourceConnectionKey))
			.where(
				and(
					matchesItemKeys(sourceSnapshot.itemKey, keys),
					inArray(sourceConnection.provider, [...OPENALEX_WORK_PROVIDERS]),
					not(itemSourceLink.remoteDeleted),
					ne(sourceConnection.status, "removed"),
					sql`jsonb_typeof(${sourceSnapshot.payload} #> '{open_access,is_oa}') = 'boolean'`,
				),
			)
			.groupBy(sourceSnapshot.itemKey)),
		database
			.select({ itemKey: itemOpenAccessLookup.itemKey, doi: itemOpenAccessLookup.doi, isOpenAccess: itemOpenAccessLookup.isOpenAccess })
			.from(itemOpenAccessLookup)
			.where(and(matchesItemKeys(itemOpenAccessLookup.itemKey, keys), isNotNull(itemOpenAccessLookup.isOpenAccess)))
			.prepare("record_access_lookups").execute(),
	]);
	const fromWork = new Map(works.map((row) => [row.itemKey, row.isOpenAccess]));
	const lookupOf = new Map(lookups.map((row) => [row.itemKey, row]));
	return (key, doi) => {
		const lookup = lookupOf.get(key);
		return fromWork.get(key) ?? (lookup && (doi === undefined || lookup.doi === doi) ? lookup.isOpenAccess : null);
	};
}

/**
 * What OpenAlex says about one record, whatever an editor chose and whether or not readers can see it: its OpenAlex
 * work, else the last answer for its DOI. Given a DOI, such as one a draft changes to, the answer counts only for that
 * DOI; otherwise it counts whichever DOI it was for, as the record is looked up again soon after its DOI changes.
 */
export async function readOpenAccessFromSources(
	database: Pick<Database | DatabaseTransaction, "select">,
	key: string,
	doi?: string | null,
) {
	const fromSources = await readSourceOpenAccess(database, [key]);
	return fromSources(key, doi);
}

const text = (value: unknown) => (typeof value === "string" ? value : null);

/**
 * What OpenAlex says about a record as a draft or a submitted version shows it. A version that changes the record's DOI
 * or Extra is asked about the DOI it changes to: what OpenAlex said about the old one would mislead.
 */
export async function readOpenAccessFromSourcesFor(
	database: Pick<Database | DatabaseTransaction, "select">,
	key: string,
	payload: Readonly<Record<string, unknown>>,
) {
	const [published] = await database.select({ DOI: item.DOI, extra: item.extra }).from(item).where(eq(item.key, key));
	const same = (field: "DOI" | "extra") => text(payload[field]) === (published?.[field] ?? null);
	const doi = same("DOI") && same("extra") ? undefined : resolvePublicDoi({ DOI: text(payload.DOI), extra: text(payload.extra) });
	return readOpenAccessFromSources(database, key, doi);
}
