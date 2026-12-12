import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

import { databaseFor, type PooledDatabase } from "@/db/postgres";
import { ADMIN_LIVE_CHANNEL } from "@/lib/admin/live-contract";
import {
	countPublicRecords,
	keepSourceCounts,
	publicRecordCounter,
	readSearchProgress,
	readSourceStatuses,
	sourceCountInputs,
	type SourceCounts,
} from "./source-status";

const COUNTS_CHANNEL = "source_counts_changed";
const countedTables = [...sourceCountInputs.admin, ...sourceCountInputs.screening].map((table) => `"${table}"`);

type Listener = { version: symbol; pending?: string };

/** See migrations 0106 and 0118. A new connection must start listening before
 * it reads anything. A replacement never inherits the old connection's counts. */
const listeners = new WeakMap<PoolClient, Listener>();
async function countVersion(client: PoolClient) {
	const listening = listeners.get(client);
	if (!listening) {
		const state: Listener = { version: Symbol() };
		await client.query(`LISTEN ${ADMIN_LIVE_CHANNEL}; LISTEN ${COUNTS_CHANNEL}`);
		client.on("notification", ({ channel, payload }) => {
			if (channel === COUNTS_CHANNEL) {
				if (payload === state.pending) state.pending = undefined;
				else if (!payload?.startsWith("check:")) state.version = Symbol();
			} else if (channel === ADMIN_LIVE_CHANNEL && payload && sourceCountInputs.admin.includes(payload)) {
				state.version = Symbol();
			}
		});
		listeners.set(client, state);
		return state.version;
	}
	// PostgreSQL delivers notifications in commit order. Only reuse counts
	// after receiving our marker behind any writes already committed.
	listening.pending = `check:${randomUUID()}`;
	// Also fail closed if migration 0118 hasn't run or was rolled back.
	const { rows } = await client.query<{ covered: boolean }>(
		`SELECT pg_notify($1, $2), count(*) = cardinality($3::regclass[]) AS covered
		 FROM pg_trigger WHERE tgname = $1 AND tgrelid = ANY($3::regclass[]) AND tgenabled IN ('O', 'A')`,
		[COUNTS_CHANNEL, listening.pending, countedTables],
	);
	if (listening.pending || !rows[0]?.covered) listening.version = Symbol();
	return listening.version;
}

type IdleReport = { version: symbol; sources: string; counts: SourceCounts; records: number };

/** Only the reporting loop owns these counts. Every report still reads
 * progress, errors, leases and the search queue, including after a failed post. */
export function workerSourceReports(database: PooledDatabase, hiddenTags: readonly string[]) {
	let active: { counts: ReturnType<typeof keepSourceCounts>; records: () => Promise<number> } | undefined;
	// Several lanes share the pool. Each listener can vouch only for its own
	// counts, even when the pool alternates between two healthy connections.
	let idle = new WeakMap<PoolClient, IdleReport>();

	return async function read(busy: boolean) {
		if (busy) {
			if (!active) idle = new WeakMap();
			active ??= { counts: keepSourceCounts({ reuseSearchable: true }), records: publicRecordCounter(database, { hiddenTags }) };
			const sources = await readSourceStatuses(database, { counts: active.counts, hiddenTags });
			return { sources, records: await active.records() };
		}
		active = undefined;

		// One connection for the whole idle report. Release it for the activity
		// checks between reports and for the full pool when an import starts.
		const client = await database.$client.connect();
		const lost = () => { idle.delete(client); };
		client.on("error", lost);
		try {
			const version = await countVersion(client);
			const db = databaseFor(client);
			let report = idle.get(client);
			const sources = await readSourceStatuses(db, {
				hiddenTags,
				counts: async (key, count) => {
					// Empty sweeps still change lastSuccessAt. Only the set of counted sources
					// and changes to the tables behind the totals matter here.
					if (report?.version === version && report.sources === key.sources) {
						return { ...report.counts, search: await readSearchProgress(db) };
					}
					const counts = await count();
					const records = await countPublicRecords(db, hiddenTags);
					report = { version, sources: key.sources, counts, records };
					idle.set(client, report);
					return counts;
				},
			});
			if (!report) throw new Error("Missing source counts for this report");
			return { sources, records: report.records };
		} finally {
			client.off("error", lost);
			client.release();
		}
	};
}
