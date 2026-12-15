import { eq, sql, type AnyColumn, type Placeholder } from "drizzle-orm";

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

/** PostgreSQL can reuse a plan for one key where ANY often needs a new plan on every read.
 * Keep the statement names separate because the SQL differs. */
export function recordRead(keys: readonly string[]) {
	const one = keys.length === 1;
	return {
		one,
		match: (column: AnyColumn) => one ? eq(column, keys[0]) : matchesItemKeys(column, keys),
		name: (base: string) => one ? `${base}_one` : base,
		// A generic batch plan for these joins can loop over hidden tags for every link.
		prepareSingle<T>(
			name: string,
			query: PromiseLike<T> & { prepare: (name: string) => { execute: () => Promise<T> } },
		): PromiseLike<T> {
			return one ? query.prepare(name).execute() : query;
		},
	};
}
