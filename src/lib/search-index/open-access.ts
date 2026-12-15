import { and, eq, isNotNull, sql } from "drizzle-orm";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { itemSourceLink, sourceConnection, sourceSnapshot } from "@/db/schema/source";
import { item } from "@/db/schema/tables/item";
import { itemOpenAccessLookup } from "@/db/schema/tables/itemOpenAccessLookup";
import { resolvePublicDoi } from "@/lib/publication/publication-identifier-summary";
import { currentWork } from "./item-sources";
import { recordRead } from "@/db/record-queries";

const matchingLink = and(
	eq(itemSourceLink.itemKey, sourceSnapshot.itemKey),
	eq(itemSourceLink.sourceConnectionKey, sourceSnapshot.sourceConnectionKey),
);
const matchingWork = and(eq(sourceConnection.key, sourceSnapshot.sourceConnectionKey), currentWork);
const workCopies = sql`${sourceSnapshot}
	JOIN ${itemSourceLink} ON ${matchingLink}
	JOIN ${sourceConnection} ON ${matchingWork}`;
const accessFlag = sql`${sourceSnapshot.payload} #>> '{open_access,is_oa}'`;
const knownAccess = sql`jsonb_typeof(${sourceSnapshot.payload} #> '{open_access,is_oa}') = 'boolean'`;
// Overlapping searches each keep a copy. The newest OpenAlex version wins.
const newestFirst = sql`${sourceSnapshot.remoteVersion} DESC NULLS LAST, ${sourceSnapshot.fetchedAt} DESC, ${sourceSnapshot.sourceConnectionKey}`;

/** Whether a search still finds the work, even if OpenAlex hasn't said whether it is open. */
export const hasCurrentOpenAlexWork = (itemKey: unknown) => sql`EXISTS (
	SELECT 1 FROM ${workCopies} WHERE ${sourceSnapshot.itemKey} = ${itemKey})`;

/** The same answer as the batch read, for a query that ranks records one at a time. */
export const newestWorkAccess = (itemKey: unknown) => sql`
	SELECT (${accessFlag})::boolean AS open FROM ${workCopies}
	WHERE ${sourceSnapshot.itemKey} = ${itemKey} AND ${knownAccess}
	ORDER BY ${newestFirst} LIMIT 1`;

/**
 * Reads whether records are open access as readers see them: an editor's choice, else what OpenAlex says
 * ({@link readSourceOpenAccess}). Every caller gets the choice, so a change OpenAlex makes under it changes nothing.
 */
export async function readOpenAccess(
	database: Pick<Database | DatabaseTransaction, "select">,
	input: readonly string[] | { records: readonly Pick<typeof item.$inferSelect, "key" | "openAccess">[]; workKeys: readonly string[] },
): Promise<(key: string, doi: string | null) => boolean | null> {
	const keys = "records" in input ? input.records.map(row => row.key) : input;
	if (keys.length === 0) return () => null;
	const records = recordRead(keys);
	const [fromSources, choices] = await Promise.all([
		readSourceOpenAccess(database, keys, "records" in input ? input.workKeys : keys),
		"records" in input ? input.records : database
			.select({ key: item.key, openAccess: item.openAccess })
			.from(item)
			.where(and(records.match(item.key), isNotNull(item.openAccess)))
			.prepare(records.name("record_access_choices")).execute(),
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
	workKeys: readonly string[] = keys,
): Promise<(key: string, doi?: string | null) => boolean | null> {
	const records = recordRead(keys);
	const linked = recordRead(workKeys);
	const [works, lookups] = await Promise.all([
		workKeys.length === 0 ? [] : linked.prepareSingle("record_access_works", database
			.select({
				itemKey: sourceSnapshot.itemKey,
				isOpenAccess: sql<boolean>`(array_agg((${accessFlag})::boolean ORDER BY ${newestFirst}))[1]`,
			})
			.from(sourceSnapshot)
			.innerJoin(itemSourceLink, matchingLink)
			.innerJoin(sourceConnection, matchingWork)
			.where(and(linked.match(sourceSnapshot.itemKey), knownAccess))
			.groupBy(sourceSnapshot.itemKey)),
		database
			.select({ itemKey: itemOpenAccessLookup.itemKey, doi: itemOpenAccessLookup.doi, isOpenAccess: itemOpenAccessLookup.isOpenAccess })
			.from(itemOpenAccessLookup)
			.where(and(records.match(itemOpenAccessLookup.itemKey), isNotNull(itemOpenAccessLookup.isOpenAccess)))
			.prepare(records.name("record_access_lookups")).execute(),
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
