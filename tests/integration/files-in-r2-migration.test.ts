import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";

const OLD = "https://ocivvlhqiwtxvnycqnia.supabase.co/storage/v1/object/public/el-public-1a";
const NEW = "https://files.openscholar.ai/el-public-1a";

it("points saved file addresses at R2, and sends each record to the index and Openscholar again", async () => {
	await withIsolatedPublicationDatabase(async (_database, client) => {
		const files = [
			["PAPERAAA", "CHILDAAA", `${OLD}/sources/openalex/W1:pdf/document.pdf`, `${OLD}/sources/openalex/W1:pdf/cover.jpg`],
			["PAPERBBB", "CHILDBBB", "https://journal.example.org/a:b.pdf", null],
		];
		for (const [parent, child, url, cover] of files) {
			for (const [key, itemType, parentItem] of [[parent, "Report", null], [child, "Attachment", parent]]) {
				await client.query(`INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, 'native', $1)`, [key]);
				await client.query(`INSERT INTO "item" ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "title") VALUES ($1, 'native', $1, $2, $3, 'A record')`, [key, itemType, parentItem]);
				await client.query(`INSERT INTO "outbox" ("entityType", "entityKey", operation, revision, "processedAt") SELECT 'item', key, 'upsert', revision, now() FROM "item" WHERE key = $1`, [key]);
			}
			await client.query(`UPDATE "item" SET url = $2, "PDFCoverPageImage" = $3 WHERE key = $1`, [child, url, cover]);
		}
		await client.query(`INSERT INTO "itemFilePublication" ("itemKey", "sourceConnectionKey", "parentItemKey", "uploadRevision", "revision", "sourceObjectPath", "sourceCoverObjectPath", "objectPath", "publicUrl", "coverObjectPath", "coverPublicUrl", "filename", "contentType", "sizeBytes", "sha256", "md5", "coverWidth", "coverHeight", "pageCount", "publishedAt")
			VALUES ('CHILDAAA', 'native', 'PAPERAAA', 1, 1, 'a', 'b', 'a', $1, 'b', $2, 'a.pdf', 'application/pdf', 1, repeat('a', 64), repeat('a', 32), 1, 1, 1, now())`, [files[0]![2], files[0]![3]]);
		await client.query(`UPDATE "topicAssociationDelivery" SET "nextAttemptAt" = NULL`);

		await client.query("BEGIN");
		for (const statement of readFileSync("drizzle/0122_files-in-r2.sql", "utf8").split("--> statement-breakpoint")) await client.query(statement);
		await client.query("COMMIT");

		const rows = async (query: string) => (await client.query(query)).rows;
		const moved = { url: `${NEW}/sources/openalex/W1%3Apdf/document.pdf`, cover: `${NEW}/sources/openalex/W1%3Apdf/cover.jpg` };
		expect(await rows(`SELECT url, "PDFCoverPageImage" AS cover FROM "item" WHERE "parentItem" IS NOT NULL ORDER BY key`)).toEqual([moved, { url: files[1]![2], cover: null }]);
		expect(await rows(`SELECT "publicUrl" AS url, "coverPublicUrl" AS cover FROM "itemFilePublication"`)).toEqual([moved]);
		expect(await rows(`SELECT "entityKey" AS key FROM "outbox" WHERE "processedAt" IS NULL`)).toEqual([{ key: "CHILDAAA" }]);
		expect(await rows(`SELECT "itemKey" AS key FROM "topicAssociationDelivery" WHERE "nextAttemptAt" IS NOT NULL`)).toEqual([{ key: "PAPERAAA" }]);
		// The list of records follows later changes again.
		expect(await rows(`SELECT tgname FROM pg_trigger WHERE tgenabled = 'D'`)).toEqual([]);
	});
});
