import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";

import { schema } from "./database-schema";

const MAX_DATABASE_CONNECTIONS = 3;

export function databaseFor<T extends Pool | PoolClient>(client: T) {
	return drizzle({ client, schema });
}

export function createPostgresDatabaseResource(
	databaseUrl: string,
	maxConnections = MAX_DATABASE_CONNECTIONS,
	idleTimeoutMillis = 5_000,
) {
	const pool = new Pool({
		connectionString: databaseUrl,
		max: maxConnections,
		idleTimeoutMillis,
		connectionTimeoutMillis: 5_000,
	});

	return {
		database: databaseFor(pool),
		dispose: () => pool.end(),
		pool,
	};
}

export type PooledDatabase = ReturnType<typeof createPostgresDatabaseResource>["database"];
