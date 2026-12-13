import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { and, eq, isNull } from "drizzle-orm";
import { itemSourceLink, outbox, sourceConnection, sourceWritebackJob } from "@opendeved/evidence-library-core";
import { item } from "@/db/schema/tables/item";
import type { PooledDatabase } from "@/db/postgres";
import { sourceSnapshot } from "@/db/schema/source";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { generateSearchProjectionPlans } from "@/lib/search-index/projection";
import { syncOpenAlexSource } from "@/lib/source-ingestion/openalex/sync";
import { publicRecordCounter, readSourceStatuses } from "@/lib/source-ingestion/source-status";
import { createNativeItemDraft, openItemDraft, publishItemDraft, publishItemDraftWithContext } from "@/lib/admin/native-item-service";
import { SourceWritebackAdapterRegistry } from "@/lib/source-writeback/adapter";
import { resolveAdminSourceWritebackConflict, setAdminItemWritebackSources } from "@/lib/admin/source-writeback-service";
import { maximalLibraryConfig } from "../fixtures/library-config";
import { withIsolatedPublicationDatabase } from "../helpers/isolated-publication-database";

const config = libraryConfigSchema.parse(maximalLibraryConfig);
const settings = (name: string) => ({
	name,
	searchUrl: "/results/saved-search-1",
	approvedQuery: { version: "v1", approvedAt: "2026-10-20T10:00:00Z", query: { search: name } },
	downloadPdfs: false,
});
const work = { id: "https://openalex.org/W1", type: "article", title: "Housing wealth and mobility", updated_date: "2026-10-20T10:00:00Z" };

it("indexes every source that holds a record, and searches it again when a source takes it up or lets it go", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await db.insert(sourceConnection).values(
			[["oa-core", "Wealth and mobility"], ["oa-housing", "Community Infrastructure"]].map(([key, name]) => ({
				key, provider: "openalex" as const, scopeKind: "query" as const, displayName: name, config: settings(name),
			})),
		);
		const run = async (key: string, results: unknown[]) => {
			const [connection] = await db.select().from(sourceConnection).where(eq(sourceConnection.key, key));
			await syncOpenAlexSource(
				{ database: db, sourceConnection: connection!, credentialResolver: async () => "test-key", heartbeat: async () => {} },
				{ fetch: async () => Response.json({ meta: { count: results.length, next_cursor: null }, results }), sleep: async () => {} },
			);
		};
		const recordKey = async () => (await db.select({ key: item.key }).from(item).where(eq(item.sourceRecordKey, "W1")))[0]!.key;
		const sourcesOf = async (key: string) => {
			const documents = [];
			for await (const plan of generateSearchProjectionPlans(db, config, [{ entityType: "item", entityKey: key }])) documents.push(...plan.documents);
			return documents[0]?.sources;
		};
		const searchedAgain = async (key: string) =>
			(await db.select().from(outbox).where(and(eq(outbox.entityKey, key), isNull(outbox.processedAt)))).length > 0;
		const markSearched = (key: string) => db.update(outbox).set({ processedAt: new Date() }).where(eq(outbox.entityKey, key));

		await run("oa-core", [work]);
		const key = await recordKey();
		expect(await sourcesOf(key)).toEqual(["oa-core"]);

		// The second search finds the same work, unchanged: one record, now in both sources. The record itself is the
		// same, so it keeps its revision and its deposits are left alone.
		await markSearched(key);
		const revision = async () => (await db.select({ revision: item.revision }).from(item).where(eq(item.key, key)))[0]!.revision;
		const before = await revision();
		await run("oa-housing", [work]);
		expect(await recordKey()).toBe(key);
		expect(await searchedAgain(key)).toBe(true);
		expect(await revision()).toBe(before);
		expect(await sourcesOf(key)).toEqual(["oa-core", "oa-housing"]);
		// Each source counts the record, and the community, which reports its own total, holds it once.
		const searchable = new Map((await readSourceStatuses(db, { hiddenTags: [] })).map((status) => [status.key, status.searchable]));
		// The Added papers source every community has holds none of these.
		expect(searchable).toEqual(new Map([["added-papers", 0], ["oa-core", 1], ["oa-housing", 1]]));
		expect(await publicRecordCounter(db, { hiddenTags: [] })()).toBe(1);

		// The second search's weekly full scan no longer finds it: the record stays, held by the first alone.
		await markSearched(key);
		const [housing] = await db.select().from(sourceConnection).where(eq(sourceConnection.key, "oa-housing"));
		await db.update(sourceConnection)
			.set({ syncCursor: { ...(housing!.syncCursor as Record<string, unknown>), reconciledAt: new Date(Date.now() - 8 * 24 * 60 * 60_000).toISOString() } })
			.where(eq(sourceConnection.key, "oa-housing"));
		await db.update(sourceSnapshot).set({ fetchedAt: new Date("2020-01-01T00:00:00Z") }).where(eq(sourceSnapshot.sourceConnectionKey, "oa-housing"));
		await run("oa-housing", []);
		expect(await searchedAgain(key)).toBe(true);
		expect(await sourcesOf(key)).toEqual(["oa-core"]);
	});
}, 120_000);

async function reportWithNotes(db: PooledDatabase) {
	const sources = ["alpha", "beta", "paused"].map(key => ({ key, writebackEnabled: true }));
	for (const { key } of sources) {
		await db.insert(sourceConnection).values({ key, provider: "zotero", scopeKind: "group", externalScopeKey: key });
	}
	const { itemKey: parent } = await createNativeItemDraft(db, { itemType: "Report", title: "Skills" });
	await publishItemDraft(db, parent);
	const notes = [];
	for (const note of ["One", "Two"]) {
		const { itemKey } = await createNativeItemDraft(db, { itemType: "Note", note, parentItem: parent });
		await publishItemDraft(db, itemKey);
		notes.push(itemKey);
	}
	const [first, second] = notes.sort();
	return { parent, first: first!, second: second!, notes, sources };
}

it.each(["select", "republish"])("%s applies the parent’s sources separately to each note and keeps paused links", async (action) => {
	await withIsolatedPublicationDatabase(async (db) => {
		const { parent, first, second, notes, sources } = await reportWithNotes(db);
		const links = [
			{ itemKey: first, sourceConnectionKey: "alpha", writebackEnabled: false },
			{ itemKey: second, sourceConnectionKey: "beta", writebackEnabled: true },
			{ itemKey: second, sourceConnectionKey: "paused", writebackEnabled: true },
		];
		await db.insert(itemSourceLink).values(links.map(link => ({ ...link, sourceRecordKey: link.itemKey, remoteVersion: "17" })));
		const sourceKeys = ["alpha", "beta"];
		if (action === "select") {
			await setAdminItemWritebackSources(db, parent, sourceKeys, { sources });
		} else {
			await openItemDraft(db, parent);
			await publishItemDraftWithContext(db, parent, { sourceKeys, writebackConfig: { sources } });
		}

		const held = await db.select().from(itemSourceLink).orderBy(itemSourceLink.sourceConnectionKey);
		for (const key of [parent, ...notes]) {
			expect(held.filter(link => link.itemKey === key && link.writebackEnabled).map(link => link.sourceConnectionKey)).toEqual(["alpha", "beta"]);
		}
		expect(held.find(link => link.sourceConnectionKey === "paused")).toMatchObject({ itemKey: second, writebackEnabled: false, remoteVersion: "17" });
		expect(held.filter(link => link.remoteCheckRequestedAt !== null).map(link => link.itemKey)).toEqual([first]);
		const jobs = await db.select().from(sourceWritebackJob).orderBy(sourceWritebackJob.id);
		expect(jobs.map(job => [job.itemKey, job.sourceConnectionKey])).toEqual([
			[parent, "alpha"], [parent, "beta"], [first, "alpha"], [first, "beta"], [second, "alpha"],
		]);
	});
});

it("reuses failed jobs when resuming a source but leaves a running sibling with its worker", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		const { parent, first, second, sources } = await reportWithNotes(db);
		const select = (keys: string[]) => setAdminItemWritebackSources(db, parent, keys, { sources });
		await select(["alpha"]);
		await select([]);
		const jobs = () => db.select().from(sourceWritebackJob).orderBy(sourceWritebackJob.id);
		const original = await jobs();
		await db.update(itemSourceLink).set({ dirtyFields: ["collections"] }).where(eq(itemSourceLink.itemKey, first));
		await db.update(sourceWritebackJob)
			.set({ leaseOwner: "worker", leaseExpiresAt: new Date(Date.now() + 60_000), dirtyFields: ["title"] })
			.where(eq(sourceWritebackJob.itemKey, first));
		await db.update(sourceWritebackJob)
			.set({ attempts: 5, deadLetteredAt: new Date(), lastError: "offline", dirtyFields: ["title"] })
			.where(eq(sourceWritebackJob.itemKey, second));
		const [, running] = await jobs();
		await select(["alpha", "alpha"]);
		const resumed = await jobs();
		expect(resumed.map(job => job.id)).toEqual(original.map(job => job.id));
		expect(resumed[1]).toEqual(running);
		expect(resumed[2]).toMatchObject({ attempts: 0, deadLetteredAt: null, lastError: null });
		expect(resumed[2]!.dirtyFields).toEqual(expect.arrayContaining(["title", "tags"]));
		const [link] = await db.select().from(itemSourceLink).where(eq(itemSourceLink.itemKey, first));
		expect(link!.dirtyFields).toEqual(expect.arrayContaining(["title", "tags", "collections"]));
	});
});

it("resets an existing job when keeping a local copy on a paused link, without adding a job", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		const { parent, sources } = await reportWithNotes(db);
		await setAdminItemWritebackSources(db, parent, ["alpha"], { sources });
		await setAdminItemWritebackSources(db, parent, [], { sources });
		await db.update(sourceWritebackJob).set({ attempts: 4, deadLetteredAt: new Date() });
		await db.update(itemSourceLink).set({ conflictRemoteVersion: "14" }).where(eq(itemSourceLink.itemKey, parent));
		await db.insert(itemSourceLink).values({
			itemKey: parent, sourceRecordKey: parent, sourceConnectionKey: "beta", conflictRemoteVersion: "21",
		});
		const runtime = { credentialResolver: async () => "unused", registry: new SourceWritebackAdapterRegistry() };
		for (const key of ["alpha", "beta"]) {
			await resolveAdminSourceWritebackConflict(db, parent, key, "send-local", { sources }, runtime);
		}
		const jobs = await db.select().from(sourceWritebackJob).where(eq(sourceWritebackJob.itemKey, parent));
		expect(jobs).toMatchObject([{ sourceConnectionKey: "alpha", attempts: 0, deadLetteredAt: null }]);
		const links = await db.select().from(itemSourceLink).where(eq(itemSourceLink.itemKey, parent));
		expect(links).toHaveLength(2);
		for (const link of links) {
			expect(link).toMatchObject({ writebackEnabled: false, conflictRemoteVersion: null });
			expect(link.dirtyFields).toContain("tags");
		}
	});
});

it("reports the colliding note and rolls the entire source selection back", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		const { parent, first, second, sources } = await reportWithNotes(db);
		await db.insert(itemSourceLink).values({ itemKey: first, sourceRecordKey: second, sourceConnectionKey: "alpha" });
		const links = await db.select().from(itemSourceLink);
		const events = () => db.select().from(outbox).orderBy(outbox.id);
		const before = await events();
		await expect(setAdminItemWritebackSources(db, parent, ["beta", "alpha"], { sources })).rejects.toMatchObject({
			name: "SourceWritebackTargetKeyCollisionError",
			message: expect.stringContaining(`${second} is already used by another record in writeback target alpha`),
		});
		expect(await db.select().from(itemSourceLink)).toEqual(links);
		expect(await db.select().from(sourceWritebackJob)).toHaveLength(0);
		expect(await events()).toEqual(before);
	});
});

it("searches a record again once an editor sends it to a source, which then holds it", async () => {
	await withIsolatedPublicationDatabase(async (db) => {
		await db.insert(sourceConnection).values({ key: "zotero-maximal", provider: "zotero", scopeKind: "group", externalScopeKey: "6632364" });
		const created = await createNativeItemDraft(db, { itemType: "Report", title: "Wealth taxes" });
		await publishItemDraft(db, created.itemKey);
		await db.update(outbox).set({ processedAt: new Date() }).where(eq(outbox.entityKey, created.itemKey));

		await setAdminItemWritebackSources(db, created.itemKey, ["zotero-maximal"], config);

		const waiting = await db.select().from(outbox).where(and(eq(outbox.entityKey, created.itemKey), isNull(outbox.processedAt)));
		expect(waiting).toHaveLength(1);
		const documents = [];
		for await (const plan of generateSearchProjectionPlans(db, config, [{ entityType: "item", entityKey: created.itemKey }])) documents.push(...plan.documents);
		expect(documents[0]?.sources).toEqual(["zotero-maximal"]);
	});
});
