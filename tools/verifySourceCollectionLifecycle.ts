import { deepStrictEqual, rejects } from "node:assert/strict";

import {
	collectionIdentity,
	collectionSourceLink,
	itemDraft,
	itemIdentity,
	itemSourceLink,
	outbox,
	sourceConnection,
	sourceWritebackJob,
} from "@opendeved/evidence-library-core";
import { and, eq, inArray } from "drizzle-orm";

import { createPostgresDatabaseResource } from "../src/db/postgres";
import { collection } from "../src/db/schema/tables/collection";
import { item } from "../src/db/schema/tables/item";
import { itemToCollection } from "../src/db/schema/tables/itemToCollection";
import {
	CollectionWritebackUnavailableError,
	createAdminCollection,
	deleteAdminCollection,
	moveAdminCollection,
	renameAdminCollection,
	restoreAdminCollection,
} from "../src/lib/admin/collection-mutation-service";
import { advanceOpenItemDraftBaseRevisions } from "../src/lib/admin/draft-revision";
import {
	createNativeItemDraft,
	publishItemDraft,
} from "../src/lib/admin/native-item-service";
import { writeSourceIngestionBatch } from "../src/lib/source-ingestion/transactional-writer";
import { markWritebackChanges } from "../src/lib/source-writeback/queue";

const databaseUrl = process.env.DATABASE_URL_POST;
if (!databaseUrl) throw new Error("DATABASE_URL_POST is required");
const verifiedDatabaseUrl = databaseUrl;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function writebackDenied(reason: CollectionWritebackUnavailableError["reason"]) {
	return (error: unknown) => error instanceof CollectionWritebackUnavailableError && error.reason === reason;
}

async function removeFixture(
	database: ReturnType<typeof createPostgresDatabaseResource>["database"],
	connectionKey: string,
	createdKeys: string[],
	memberKeys: string[],
) {
	for (const memberItemKey of memberKeys) {
		await database
			.delete(outbox)
			.where(eq(outbox.entityKey, memberItemKey));
		await database
			.delete(itemToCollection)
			.where(eq(itemToCollection.itemKey, memberItemKey));
		await database.delete(item).where(eq(item.key, memberItemKey));
		await database
			.delete(itemIdentity)
			.where(eq(itemIdentity.key, memberItemKey));
	}
	if (createdKeys.length > 0) {
		await database
			.delete(outbox)
			.where(inArray(outbox.entityKey, createdKeys));
		await database
			.delete(collection)
			.where(inArray(collection.key, createdKeys));
		await database
			.delete(collectionIdentity)
			.where(inArray(collectionIdentity.key, createdKeys));
	}
	await database
		.delete(sourceConnection)
		.where(eq(sourceConnection.key, connectionKey));
}

async function verify() {
	const resource = createPostgresDatabaseResource(verifiedDatabaseUrl);
	const database = resource.database;
	const marker = `${process.pid}-${Date.now()}`;
	const connectionKey = `source-collection-${marker}`.slice(0, 64);
	const enabledOptions = {
		writebackConfig: {
			sources: [{ key: connectionKey, writebackEnabled: true }],
		},
	};
	const disabledOptions = { writebackConfig: { sources: [] } };
	const createdKeys: string[] = [];
	const memberKeys: string[] = [];
	let cursor: Record<string, unknown> = {};

	const ingest = async (
		collections: Array<
			| {
					operation: "delete";
					raw: { deleted: true };
					remoteVersion: string;
					sourceRecordKey: string;
			  }
			| {
					data: {
						name: string;
						numCollections: number;
						numItems: number;
						relations: Record<string, never>;
					};
					operation: "upsert";
					parentSourceRecordKey: string | null;
					raw: Record<string, unknown>;
					remoteVersion: string;
					sourceRecordKey: string;
			  }
		>,
	) => {
		const nextCursor = { revision: Date.now() + Math.random() };
		const result = await writeSourceIngestionBatch(database, {
			collections,
			expectedCursor: cursor,
			fetchedAt: new Date(),
			items: [],
			mappingProfileVersion: "source-collection-lifecycle-v1",
			nextCursor,
			sourceConnectionKey: connectionKey,
		});
		cursor = nextCursor;
		return result;
	};

	try {
		await database.insert(sourceConnection).values({
			externalScopeKey: marker,
			key: connectionKey,
			provider: "zotero",
			scopeKind: "group",
		});
		const parent = await createAdminCollection(
			database,
			{
				name: "Source parent",
				parentCollection: null,
				sourceConnectionKey: connectionKey,
			},
			enabledOptions,
		);
		createdKeys.push(parent.key);
		const child = await createAdminCollection(
			database,
			{
				name: "Source child",
				parentCollection: parent.key,
				sourceConnectionKey: connectionKey,
			},
			enabledOptions,
		);
		createdKeys.push(child.key);

		const [parentLink, childLink] = await database
			.select()
			.from(collectionSourceLink)
			.where(inArray(collectionSourceLink.collectionKey, createdKeys));
		const createJobs = await database
			.select()
			.from(sourceWritebackJob)
			.where(inArray(sourceWritebackJob.collectionKey, createdKeys));
		assert(parentLink?.writebackEnabled, "New parent did not enable writeback");
		assert(childLink?.writebackEnabled, "New child did not enable writeback");
		deepStrictEqual(createJobs.map(job => job.operation), ["upsert", "upsert"]);

		const renamed = await renameAdminCollection(
			database,
			child.key,
			{ expectedRevision: child.revision, name: "Renamed source child" },
			enabledOptions,
		);
		const moved = await moveAdminCollection(
			database,
			child.key,
			{ expectedRevision: renamed.revision, position: "root" },
			enabledOptions,
		);
		assert(moved.collection.parentCollection === null, "Child did not move to the root");
		assert(moved.collection.revision === renamed.revision + 1, "Move did not advance the child revision");

		await moveAdminCollection(
			database,
			child.key,
			{
				expectedRevision: moved.collection.revision,
				position: "inside",
				targetCollection: parent.key,
			},
			enabledOptions,
		);
		// Only the first member has writeback enabled. Both retain their edits,
		// but only a draft based on the current revision can move forward.
		async function addMember(writebackEnabled: boolean, recordKey: string) {
			const { itemKey } = await createNativeItemDraft(database, {
				itemType: "Report",
				title: "Collection restore multi-source member",
			});
			memberKeys.push(itemKey);
			await publishItemDraft(database, itemKey);
			const [current] = await database.select({ revision: item.revision }).from(item).where(eq(item.key, itemKey));
			const baseRevision = writebackEnabled ? current!.revision : current!.revision - 1;
			await database.insert(itemDraft).values({ itemKey, baseRevision, patch: { title: "Pending" } });
			await database.insert(itemSourceLink).values({
				itemKey,
				remoteVersion: "1",
				sourceConnectionKey: connectionKey,
				sourceRecordKey: recordKey,
				writebackEnabled,
				dirtyFields: ["title"],
			});
			await database.insert(itemToCollection).values({ collectionKey: child.key, itemKey });
			return { key: itemKey, revision: current!.revision + 1, draftBase: writebackEnabled ? current!.revision + 1 : baseRevision };
		}
		const active = await addMember(true, "MEMB2345");
		const disabled = await addMember(false, "MEMB2346");
		const [currentParent] = await database
			.select()
			.from(collection)
			.where(eq(collection.key, parent.key));
		const deleted = await deleteAdminCollection(
			database,
			parent.key,
			{ expectedRevision: currentParent!.revision },
			enabledOptions,
		);
		deepStrictEqual(deleted.map(row => row.deleted), [1, 1], "Delete must include the whole subtree");

		await ingest(
			deleted.map((row) => ({
				data: {
					name: `Remote stale ${row.key}`,
					numCollections: 0,
					numItems: 0,
					relations: {},
				},
				operation: "upsert" as const,
				parentSourceRecordKey:
					row.key === child.key ? parent.sourceRecordKey : null,
				raw: {
					data: { name: `Remote stale ${row.key}` },
					key: row.sourceRecordKey,
					version: 50,
				},
				remoteVersion: "50",
				sourceRecordKey: row.sourceRecordKey,
			})),
		);
		const afterStaleUpsert = await database
			.select()
			.from(collection)
			.where(inArray(collection.key, createdKeys));
		assert(
			afterStaleUpsert.every(({ deleted }) => deleted === 1),
			"Inbound upserts resurrected collections with pending local deletes",
		);

		const currentDeletedParent = afterStaleUpsert.find(
			({ key }) => key === parent.key,
		)!;
		const setChildWriteback = (writebackEnabled: boolean) =>
			database.update(collectionSourceLink)
				.set({ writebackEnabled })
				.where(eq(collectionSourceLink.collectionKey, child.key));
		const branchState = () => Promise.all([
			database.select().from(collection).where(inArray(collection.key, createdKeys)).orderBy(collection.key),
			database.select().from(outbox).where(inArray(outbox.entityKey, createdKeys)).orderBy(outbox.id),
			database.select().from(sourceWritebackJob)
				.where(inArray(sourceWritebackJob.collectionKey, createdKeys)).orderBy(sourceWritebackJob.id),
		]);
		async function checkLockedChild(mutate: typeof restoreAdminCollection | typeof deleteAdminCollection, expectedRevision: number) {
			await setChildWriteback(false);
			const before = await branchState();
			await rejects(
				mutate(database, parent.key, { expectedRevision }, enabledOptions),
				writebackDenied("item-locked"),
			);
			deepStrictEqual(await branchState(), before, "A locked child must prevent the whole branch change");
		}
		await database.transaction(async transaction => {
			const change = { key: parent.key, revision: currentDeletedParent.revision, dirtyFields: ["name"] };
			await rejects(
				markWritebackChanges(transaction, "collection", [change, change], "upsert", new Date()),
				/keys must be unique/,
			);
			const draft = { key: memberKeys[0]!, previousRevision: 1, revision: 2 };
			await rejects(
				advanceOpenItemDraftBaseRevisions(transaction, [draft, { ...draft, previousRevision: 2, revision: 3 }]),
				/keys must be unique/,
			);
		});
		await checkLockedChild(restoreAdminCollection, currentDeletedParent.revision);
		await setChildWriteback(true);
		const restored = await restoreAdminCollection(
			database,
			parent.key,
			{ expectedRevision: currentDeletedParent.revision },
			enabledOptions,
		);
		deepStrictEqual(restored.collections.map(row => row.deleted), [0, 0], "Restore must include the delete cohort");
		deepStrictEqual(restored.indexingItems.length, 2);
		for (const { key, revision, draftBase } of [active, disabled]) {
			const [member] = await database
				.select({
					revision: item.revision,
					base: itemDraft.baseRevision,
					patch: itemDraft.patch,
					fields: itemSourceLink.dirtyFields,
				})
				.from(item)
				.innerJoin(itemDraft, eq(itemDraft.itemKey, item.key))
				.innerJoin(itemSourceLink, eq(itemSourceLink.itemKey, item.key))
				.where(and(eq(item.key, key), eq(itemSourceLink.sourceConnectionKey, connectionKey)));
			deepStrictEqual(member, {
				revision, base: draftBase, patch: { title: "Pending" }, fields: ["collections", "title"],
			});
			assert(restored.indexingItems.some(row => row.key === key && row.revision === revision), "Missing indexing receipt");
		}
		const memberJobs = await database
			.select({
				key: sourceWritebackJob.itemKey,
				revision: sourceWritebackJob.canonicalRevision,
				fields: sourceWritebackJob.dirtyFields,
			})
			.from(sourceWritebackJob)
			.where(inArray(sourceWritebackJob.itemKey, memberKeys));
		deepStrictEqual(memberJobs, [{
			key: active.key, revision: active.revision, fields: ["collections", "title"],
		}], "Only the enabled link should get a membership job");

		await ingest(
			restored.collections.map((row) => ({
				operation: "delete" as const,
				raw: { deleted: true as const },
				remoteVersion: "51",
				sourceRecordKey: row.sourceRecordKey,
			})),
		);
		const afterStaleDelete = await database
			.select()
			.from(collection)
			.where(inArray(collection.key, createdKeys));
		assert(
			afterStaleDelete.every(({ deleted }) => deleted === 0),
			"Inbound deletes overrode collections with pending local restores",
		);

		const expectedRevision = afterStaleDelete.find(({ key }) => key === child.key)!.revision;
		await rejects(
			renameAdminCollection(database, child.key, { expectedRevision, name: "Must not save" }, disabledOptions),
			writebackDenied("source-disabled"),
		);

		await checkLockedChild(
			deleteAdminCollection,
			afterStaleDelete.find(({ key }) => key === parent.key)!.revision,
		);
		await rejects(
			renameAdminCollection(database, child.key, { expectedRevision, name: "Must stay locked" }, enabledOptions),
			writebackDenied("item-locked"),
		);

		const jobs = await database
			.select()
			.from(sourceWritebackJob)
			.where(inArray(sourceWritebackJob.collectionKey, createdKeys));
		const deleteJobs = jobs.filter(
			({ operation }) => operation === "delete",
		);
		const restoreJobs = jobs.filter(
			({ dirtyFields, operation }) =>
				operation === "upsert" && dirtyFields.includes("deleted"),
		);
		deepStrictEqual([deleteJobs.length, restoreJobs.length], [2, 2], "Each collection needs both durable jobs");

		console.log(
			JSON.stringify({
				childKey: child.key,
				deleteJobs: deleteJobs.length,
				parentKey: parent.key,
				restoreJobs: restoreJobs.length,
				totalJobs: jobs.length,
			}),
		);
	} finally {
		try {
			await removeFixture(database, connectionKey, createdKeys, memberKeys);
		} finally {
			await resource.dispose();
		}
	}
}

verify().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
