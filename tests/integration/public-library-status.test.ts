import { expect, it, vi } from "vitest";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { maximalLibraryConfig } from "../fixtures/library-config";
import { buildNewestRecordsQuery, buildPublicLibraryKeysQuery, buildSitemapKeysQuery, countSitemapRecords, readPublicLibraryStatus, readSitemapKeys } from "@/lib/library-export-records";
import { publicRecordCounter } from "@/lib/source-ingestion/source-status";
import { getStatisticsSnapshot } from "@/app/[locale]/statistics/queries";

vi.mock("server-only", () => ({}));

it("counts the same public records that citations and the Atom feed expose", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.content.tags.hidden = ["embargo", "HIDDEN"];
	await withIsolatedPublicationDatabase(async (database, client) => {
		expect(await readPublicLibraryStatus(database, config)).toEqual({ totalItems: 0, latestPublicationUpdatedAt: null });
		const rows = [
			["PUBAAAAA", "Report", null, null, "2026-09-09T09:00:00Z"],
			["PUBBBBBB", "Report", null, 0, "2026-09-10T15:30:00Z"],
			["DELETEDD", "Report", null, 1, "2026-09-11T12:00:00Z"],
			["CHILDDDD", "Report", "PUBAAAAA", 0, "2026-09-11T12:00:00Z"],
			["ATTACHED", "Attachment", null, 0, "2026-09-11T12:00:00Z"],
			["ANNAAAAA", "Annotation", null, 0, "2026-09-11T12:00:00Z"],
			["NTEEEEEE", "Note", null, 0, "2026-09-11T12:00:00Z"],
			["EMBARGAA", "Report", null, 0, "2026-09-11T12:00:00Z"],
			["HIDDENNN", "Report", null, 0, "2026-09-11T12:00:00Z"],
			["SCREENED", "Report", null, 0, "2026-09-11T12:00:00Z"],
		];
		for (const [key, itemType, parentItem, deleted, updatedAt] of rows) {
			await client.query('INSERT INTO "itemIdentity" ("key", "sourceConnectionKey", "sourceRecordKey") VALUES ($1, \'native\', $1)', [key]);
			await client.query('INSERT INTO "item" ("key", "sourceConnectionKey", "sourceRecordKey", "itemType", "parentItem", "deleted", "updatedAt") VALUES ($1, \'native\', $1, $2, $3, $4, $5)', [key, itemType, parentItem, deleted, updatedAt]);
		}
		await client.query(`INSERT INTO "tag" ("name") VALUES ('Hidden'), ('Embargo')`);
		await client.query(`INSERT INTO "itemToTag" ("itemKey", "tagName") VALUES ('HIDDENNN', 'Hidden'), ('EMBARGAA', 'Embargo')`);
		await client.query(`INSERT INTO "itemReading" ("itemKey", "studyType", "typeConfidence", "typedBy", "pooled", "region", "effects", "input", "contentHash", "questionSet", "model", "screenedOut")
			VALUES ('SCREENED', 'review', 0.9, 'metadata', 0.6, 'UK', 0.2, 'abstract', 'test', 1, 'fixture', true)`);
		const status = await readPublicLibraryStatus(database, config);
		expect(status).toEqual({ totalItems: 2, latestPublicationUpdatedAt: new Date("2026-09-10T15:30:00Z") });
		expect(await publicRecordCounter(database, { hiddenTags: config.content.tags.hidden })()).toBe(status.totalItems);
		const keys = (await buildPublicLibraryKeysQuery(database, config, 250)).map(record => record.key);
		expect(keys).toEqual(["PUBAAAAA", "PUBBBBBB"]);
		// The feed uses community arrival order even when only the older record has a source date.
		await client.query(`UPDATE item SET "dateAdded" = '2026-09-08' WHERE key = 'PUBAAAAA'`);
		await client.query(`UPDATE "notificationItem" SET "firstPublishedAt" = '2020-01-01' WHERE "itemKey" = 'PUBAAAAA'`);
		expect((await buildNewestRecordsQuery(database, config, 50)).map(record => record.key)).toEqual(["PUBBBBBB", "PUBAAAAA"]);
		// The sitemaps list only public records with an abstract: one that is blank once its markup is taken out counts as none.
		await client.query('UPDATE "item" SET "abstractNote" = \'What the study found.\' WHERE "key" IN (\'PUBAAAAA\', \'HIDDENNN\')');
		await client.query('UPDATE "item" SET "abstractNote" = \'<p>&nbsp;</p>\n\t\' WHERE "key" = \'PUBBBBBB\'');
		expect(await readSitemapKeys(database, config, 250, 0)).toEqual(["PUBAAAAA"]);
		expect(await countSitemapRecords(database, config)).toBe(1);
		// Every sitemap request runs this query, so it must be able to read only its own rows from the sitemap index: a
		// condition that drifts from the index's predicate puts the whole-table scan back (16 s on a 270,000-record library).
		const query = buildSitemapKeysQuery(database, config, 250, 0).toSQL();
		await client.query("SET enable_seqscan = off");
		const plan = (await client.query(`EXPLAIN ${query.sql}`, query.params)).rows.map(row => row["QUERY PLAN"]).join("\n");
		await client.query("RESET enable_seqscan");
		expect(plan).toContain("item_sitemap_key_idx");
		// A public record whose deletion flag is null cites the other. Two owners
		// assert that link. The screened-out record cites both and must count for neither.
		await client.query(`INSERT INTO "itemLink" ("fromKey", "toKey", kind, origin)
			SELECT key, 'PUBBBBBB', 'cites', 'manual' FROM item WHERE key <> 'PUBBBBBB'`);
		await client.query(`INSERT INTO "itemLink" ("fromKey", "toKey", kind, origin)
			VALUES ('PUBAAAAA', 'PUBBBBBB', 'cites', 'source:native'), ('SCREENED', 'PUBAAAAA', 'cites', 'manual')`);
		const { citationStats } = await getStatisticsSnapshot(database, { key: "library", kind: "library" }, config.content.tags.hidden, new Map(), false);
		expect(citationStats).toMatchObject({ totalItems: 2, totalCitations: 1, itemsWithCitations: 1, hIndex: 1 });
		await client.query('UPDATE "item" SET "deleted" = 1 WHERE "key" = \'PUBBBBBB\'');
		expect(await readPublicLibraryStatus(database, config)).toEqual({ totalItems: 1, latestPublicationUpdatedAt: new Date("2026-09-09T09:00:00Z") });
	});
}, 120_000);
