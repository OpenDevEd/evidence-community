import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { inject } from "vitest";
import type { TestProject } from "vitest/node";
import type { Database } from "../../src/db/database-schema";
import { createPostgresDatabaseResource } from "../../src/db/postgres";

async function waitForDatabaseConnectionsToClose(
	admin: Client,
	databaseName: string,
) {
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline) {
		const result = await admin.query<{ active: boolean }>(
			"SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1) AS active",
			[databaseName],
		);
		if (!result.rows[0]?.active) return;
		await delay(10);
	}
	throw new Error(`Database connections did not close for ${databaseName}`);
}

declare module "vitest" {
	interface ProvidedContext {
		publicationTemplate: string;
	}
}

async function createDatabase(template?: string) {
	const source = process.env.DATABASE_URL_POST;
	if (!source) throw new Error("DATABASE_URL_POST is required");
	const databaseName = `publication_test_${randomUUID().replaceAll("-", "")}`;
	const adminUrl = new URL(source);
	adminUrl.pathname = "/postgres";
	const temporaryUrl = new URL(source);
	temporaryUrl.pathname = `/${databaseName}`;
	const admin = new Client({ connectionString: adminUrl.toString() });
	await admin.connect();
	try {
		const from = template ? ` TEMPLATE "${template}"` : "";
		await admin.query(`CREATE DATABASE "${databaseName}"${from}`);
	} catch (error) {
		await admin.end();
		throw error;
	}
	return {
		name: databaseName,
		url: temporaryUrl.toString(),
		waitForDisconnect: () => waitForDatabaseConnectionsToClose(admin, databaseName),
		async drop() {
			try {
				await waitForDatabaseConnectionsToClose(admin, databaseName);
				await admin.query(`DROP DATABASE "${databaseName}"`);
			} finally {
				await admin.end();
			}
		},
	};
}

/** Vitest migrates once per run. PostgreSQL only clones a database with no open sessions. */
export async function setup(project: TestProject) {
	const template = await createDatabase();
	try {
		const resource = createPostgresDatabaseResource(template.url);
		try {
			await migrate(resource.database, { migrationsFolder: "drizzle" });
		} finally {
			await resource.dispose();
		}
		await template.waitForDisconnect();
		project.provide("publicationTemplate", template.name);
		return template.drop;
	} catch (error) {
		await template.drop();
		throw error;
	}
}

/** Each case owns a fresh copy, including its schema, sequences and committed writes. */
export async function withIsolatedPublicationDatabase(
	verify: (database: Database, client: Client) => Promise<void>,
) {
	const copy = await createDatabase(inject("publicationTemplate"));
	try {
		const resource = createPostgresDatabaseResource(copy.url);
		const client = new Client({ connectionString: copy.url });
		try {
			await client.connect();
			await verify(resource.database, client);
		} finally {
			await Promise.all([client.end(), resource.dispose()]);
		}
	} finally {
		await copy.drop();
	}
}
