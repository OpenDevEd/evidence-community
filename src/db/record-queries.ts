import { sql, type AnyColumn, type Placeholder } from "drizzle-orm";

/** UPDATE ... FROM must never have two competing changes for the same row. */
export function uniqueRecordKeys(keys: string[]) {
	if (keys.length > 1 && new Set(keys).size !== keys.length) {
		throw new Error("Record keys must be unique within a batch");
	}
	return keys;
}

type RecordKeys = readonly string[] | Placeholder;

/** Send any number of local keys or source record keys as one query parameter. */
export function recordKeyArray(keys: RecordKeys) {
	return sql`${sql.param(keys)}::varchar[]`;
}

/** One array parameter keeps prepared reads stable for any batch of record keys. */
export function matchesItemKeys(column: AnyColumn, keys: RecordKeys) {
	return sql`${column} = any(${recordKeyArray(keys)})`;
}

/** For joins sensitive to batch size, reuse only the frequent single-record plan.
 * A generic plan can loop over hidden tags for every link in an index batch. */
export function prepareSingleRecord<T>(
	keys: readonly string[],
	name: string,
	query: PromiseLike<T> & { prepare: (name: string) => { execute: () => Promise<T> } },
): PromiseLike<T> {
	return keys.length === 1 ? query.prepare(name).execute() : query;
}
