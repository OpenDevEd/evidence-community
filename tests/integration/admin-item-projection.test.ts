import { sql } from "drizzle-orm";
import type { Client } from "pg";
import { expect, it, vi } from "vitest";

import { libraryConfigSchema } from "@/config/library-config/schema";
import { getLibraryConfig } from "@/config/library-config/server";
import { getAdminItemDetail } from "@/lib/admin/library-query-service";
import { openItemDraft, saveItemDraft } from "@/lib/admin/native-item-service";
import { minimalLibraryConfig } from "../fixtures/library-config";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";

vi.mock("server-only", () => ({}));
vi.mock("@/config/library-config/server", () => ({ getLibraryConfig: vi.fn() }));

async function reports(client: Client) {
	await client.query(`
		INSERT INTO "itemIdentity" (key, "sourceConnectionKey", "sourceRecordKey")
		VALUES ('RPTAAAAA', 'native', 'RPTAAAAA'), ('RPTBBBBB', 'native', 'RPTBBBBB');
		INSERT INTO item (key, "sourceConnectionKey", "sourceRecordKey", "itemType", title, publisher, deleted)
		VALUES ('RPTAAAAA', 'native', 'RPTAAAAA', 'Report', 'First', 'A Press', 0),
			('RPTBBBBB', 'native', 'RPTBBBBB', 'Report', 'Second', 'B Press', 0);
	`);
}

async function attachments(client: Client) {
	await client.query(`
		INSERT INTO "itemIdentity" (key, "sourceConnectionKey", "sourceRecordKey")
		VALUES ('FILEAAAA', 'native', 'FILEAAAA'), ('FILEBBBB', 'native', 'FILEBBBB');
		INSERT INTO item (key, "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "contentType", url, deleted)
		VALUES ('FILEAAAA', 'native', 'FILEAAAA', 'Attachment', 'RPTAAAAA', 'application/pdf', 'https://example.org/a', 0),
			('FILEBBBB', 'native', 'FILEBBBB', 'Attachment', 'RPTAAAAA', 'application/pdf', 'https://example.org/b', 0);
	`);
}

async function commitWhileBlocked(client: Client, relatedWrite: PromiseLike<unknown>) {
	const pending = Promise.resolve(relatedWrite);
	try {
		await vi.waitFor(async () => {
			const waiters = await client.query(`
				SELECT 1 FROM pg_locks WHERE NOT granted
				AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
			`);
			expect(waiters.rowCount).toBeGreaterThan(0);
		}, { timeout: 5_000 });
	} finally {
		await client.query("COMMIT");
		await pending;
	}
}

it("shows a moved attachment at its draft parent with its published fields intact", async () => {
	vi.mocked(getLibraryConfig).mockResolvedValue(libraryConfigSchema.parse(minimalLibraryConfig));
	await withIsolatedPublicationDatabase(async (database, client) => {
		await reports(client);
		await attachments(client);
		const draft = await openItemDraft(database, "FILEAAAA");
		await saveItemDraft(database, {
			itemKey: draft.itemKey,
			expectedDraftGeneration: draft.generation,
			expectedDraftRevision: draft.draftRevision,
			expectedPayload: draft.payload,
			payload: { ...draft.payload, parentItem: "RPTBBBBB" },
		});

		const from = await getAdminItemDetail(database, "RPTAAAAA");
		const to = await getAdminItemDetail(database, "RPTBBBBB");
		expect(from.attachments.map(file => file.key)).toEqual(["FILEBBBB"]);
		expect(to.attachments).toMatchObject([{
			key: "FILEAAAA",
			parentItem: "RPTBBBBB",
			draft: { payload: { itemType: "Attachment", url: "https://example.org/a" } },
		}]);
	});
});

it("moves two PDFs together and updates each affected report once", async () => {
	await withIsolatedPublicationDatabase(async (_database, client) => {
		await reports(client);
		await attachments(client);
		const files = async () => (await client.query('SELECT key, "fileState" FROM "adminItemListProjection" ORDER BY key')).rows;
		expect(await files()).toEqual([{ key: "RPTAAAAA", fileState: "published" }, { key: "RPTBBBBB", fileState: "none" }]);

		// Count changed rows in the same transaction. A move changes the file
		// state of two records and leaves their institutions alone.
		const writes = async () => {
			const { rows } = await client.query<{ relname: string; writes: number }>(`
				SELECT relname, (n_tup_ins + n_tup_upd + n_tup_del)::int AS writes
				FROM pg_stat_xact_user_tables
				WHERE relname IN ('adminItemListProjection', 'itemInstitution')
			`);
			return Object.fromEntries(rows.map(row => [row.relname, row.writes]));
		};
		await client.query("BEGIN");
		try {
			const initial = await writes();
			await client.query(`UPDATE item SET "parentItem" = 'RPTBBBBB' WHERE "parentItem" = 'RPTAAAAA'`);
			expect(await files()).toEqual([{ key: "RPTAAAAA", fileState: "none" }, { key: "RPTBBBBB", fileState: "published" }]);
			const final = await writes();
			expect(final.adminItemListProjection - initial.adminItemListProjection).toBe(2);
			expect(final.itemInstitution - initial.itemInstitution).toBe(0);

			await client.query("SELECT refresh_admin_item_list_projection('RPTBBBBB')");
			expect(await writes()).toEqual(final);
		} finally {
			await client.query("ROLLBACK");
		}
	});
});

it("keeps a former top-level record off the list when a tag arrives during its move", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await reports(client);
		await client.query(`INSERT INTO tag (name) VALUES ('Reading')`);
		await client.query("BEGIN");
		await client.query(`UPDATE item SET "parentItem" = 'RPTAAAAA' WHERE key = 'RPTBBBBB'`);
		await commitWhileBlocked(client, database.execute(sql`
			INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('RPTBBBBB', 'Reading')
		`));
		expect((await client.query('SELECT key FROM "adminItemListProjection"')).rows).toEqual([{ key: "RPTAAAAA" }]);
		expect((await client.query('SELECT "itemKey" FROM "itemInstitution"')).rows).toEqual([{ itemKey: "RPTAAAAA" }]);
	});
});

it("keeps published affiliations and follows a draft's new parent after waiting for an editor", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await reports(client);
		await client.query(`
			INSERT INTO tag (name) VALUES ('Reading');
			INSERT INTO "itemDraft" ("itemKey", patch) VALUES ('RPTBBBBB', '{"parentItem":"RPTAAAAA"}');
		`);
		expect((await client.query('SELECT key FROM "adminItemListProjection"')).rows).toEqual([{ key: "RPTAAAAA" }]);
		expect((await client.query('SELECT "itemKey", "institutionName" FROM "itemInstitution" ORDER BY "itemKey"')).rows).toEqual([
			{ itemKey: "RPTAAAAA", institutionName: "A Press" },
			{ itemKey: "RPTBBBBB", institutionName: "B Press" },
		]);

		await client.query("BEGIN");
		await client.query(`UPDATE "itemDraft" SET patch = '{"title":"Revised"}' WHERE "itemKey" = 'RPTBBBBB'`);
		await commitWhileBlocked(client, database.execute(sql`
			INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('RPTBBBBB', 'Reading')
		`));
		expect((await client.query('SELECT key, title, tags FROM "adminItemListProjection" ORDER BY key')).rows).toEqual([
			{ key: "RPTAAAAA", title: "First", tags: [] },
			{ key: "RPTBBBBB", title: "Revised", tags: ["Reading"] },
		]);
	});
});

it("does not restore an old publisher when attachments are tagged during a draft move", async () => {
	await withIsolatedPublicationDatabase(async (database, client) => {
		await reports(client);
		await attachments(client);
		await client.query(`
			INSERT INTO tag (name) VALUES ('Reading');
			INSERT INTO "itemDraft" ("itemKey", patch) VALUES ('RPTAAAAA', '{"parentItem":"RPTBBBBB"}');
		`);

		// The report has a different draft parent. Its files still point to
		// the published report while the editor corrects its publisher.
		await client.query("BEGIN");
		await client.query(`UPDATE item SET publisher = 'New press' WHERE key = 'RPTAAAAA'`);
		await commitWhileBlocked(client, database.execute(sql`
			INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('FILEAAAA', 'Reading'), ('FILEBBBB', 'Reading')
		`));
		expect((await client.query(`
			SELECT "institutionName" FROM "itemInstitution" WHERE "itemKey" = 'RPTAAAAA'
		`)).rows).toEqual([{ institutionName: "New press" }]);
	});
});

it("says what an attachment holds from its row, and which source's publish tags reach it from its record", async () => {
	vi.mocked(getLibraryConfig).mockResolvedValue(libraryConfigSchema.parse(minimalLibraryConfig));
	await withIsolatedPublicationDatabase(async (database, client) => {
		await reports(client);
		await client.query(`
			INSERT INTO "itemIdentity" (key, "sourceConnectionKey", "sourceRecordKey")
			VALUES ('LINKPDFA', 'native', 'LINKPDFA'), ('LINKDATA', 'native', 'LINKDATA');
			INSERT INTO item (key, "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "linkMode", "contentType", url, deleted)
			VALUES ('LINKPDFA', 'native', 'LINKPDFA', 'Attachment', 'RPTAAAAA', 'linked_url', 'application/pdf', 'https://example.org/a.pdf', 0),
				('LINKDATA', 'native', 'LINKDATA', 'Attachment', 'RPTAAAAA', 'linked_url', 'text/html', 'https://example.org/data', 0);
		`);
		// The form never carries these, so an open draft leaves them as the row has them.
		await openItemDraft(database, "LINKPDFA");

		expect(await getAdminItemDetail(database, "LINKPDFA")).toMatchObject({
			fileKind: { linkMode: "linked_url", contentType: "application/pdf" },
			parentSourceConnectionKey: "native",
		});
		expect(await getAdminItemDetail(database, "LINKDATA")).toMatchObject({
			fileKind: { linkMode: "linked_url", contentType: "text/html" },
			parentSourceConnectionKey: "native",
		});
		expect(await getAdminItemDetail(database, "RPTAAAAA")).toMatchObject({
			fileKind: { linkMode: null, contentType: null },
			parentSourceConnectionKey: null,
		});
	});
});
