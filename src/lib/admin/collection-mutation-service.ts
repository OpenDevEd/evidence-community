import {
	collectionSourceLink,
	itemSourceLink,
	sourceConnection,
} from "@opendeved/evidence-library-core";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
	lockCollectionMutation,
	lockCollectionMutations,
	lockItemMutations,
} from "@/db/canonical-mutation-lock";
import type { Database } from "@/db/database-schema";
import { reserveCollectionIdentity } from "@/db/record-identity";
import { matchesItemKeys } from "@/db/record-queries";
import { collection } from "@/db/schema/tables/collection";
import { item } from "@/db/schema/tables/item";
import { itemToCollection } from "@/db/schema/tables/itemToCollection";
import { collectionBranchKeys } from "@/lib/collections";
import {
	collectionWritebackPolicies,
	evaluateSourceWritebackPolicy,
	type SourceWritebackConfiguration,
	type SourceWritebackReason,
} from "@/lib/source-writeback/policy";
import { markWritebackChanges } from "@/lib/source-writeback/queue";

import { changeCollectionBranch, collectionRestoreCohortKeys, emitBranchEvents, restoredParent } from "./collection-branches";
import { NATIVE_SOURCE_CONNECTION_KEY } from "./constants";
import { advanceOpenItemDraftBaseRevisions } from "./draft-revision";
import {
	assertExpectedNativeCollectionRevision,
	assertValidCollectionParent,
	CollectionNotFoundError,
	CollectionValidationError,
	createNativeCollection,
	deleteNativeCollection,
	moveNativeCollection,
	normalizeNativeCollectionMoveInput,
	normalizeNativeCollectionRenameInput,
	normalizeNativeCollectionRevisionInput,
	renameNativeCollection,
	requireCollectionRow,
	restorableDeletion,
	restoreNativeCollection,
} from "./native-collection-service";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type CollectionMutationOptions = {
	writebackConfig: SourceWritebackConfiguration;
};

const createCollectionInputSchema = z
	.object({
		name: z.string().trim().min(1).max(255),
		parentCollection: z.string().length(8).nullable().default(null),
		sourceConnectionKey: z
			.string()
			.trim()
			.min(1)
			.max(64)
			.default(NATIVE_SOURCE_CONNECTION_KEY),
	})
	.strict();

export class CollectionWritebackUnavailableError extends Error {
	readonly reason: SourceWritebackReason;

	constructor(collectionKey: string, reason: SourceWritebackReason) {
		super(
			`Collection writeback is unavailable (${reason}): ${collectionKey}`,
		);
		this.name = "CollectionWritebackUnavailableError";
		this.reason = reason;
	}
}

async function lockSourceCollectionMutations(
	transaction: Transaction,
	sourceConnectionKey: string,
) {
	await transaction.execute(
		sql`select pg_advisory_xact_lock(hashtextextended('admin-collections:' || ${sourceConnectionKey}, 0))`,
	);
	await transaction
		.select({ key: sourceConnection.key })
		.from(sourceConnection)
		.where(eq(sourceConnection.key, sourceConnectionKey))
		.for("update");
}

async function requireSourceWriteback(
	transaction: Transaction,
	keys: readonly string[],
	options: CollectionMutationOptions,
) {
	const policies = await collectionWritebackPolicies(transaction, keys, options.writebackConfig);
	for (const [index, policy] of policies.entries()) {
		if (!policy.effective) {
			throw new CollectionWritebackUnavailableError(keys[index]!, policy.reason);
		}
	}
}

async function requireSourceTarget(
	transaction: Transaction,
	sourceConnectionKey: string,
	options: CollectionMutationOptions,
) {
	const [connection] = await transaction
		.select()
		.from(sourceConnection)
		.where(eq(sourceConnection.key, sourceConnectionKey))
		.limit(1);
	const policy = evaluateSourceWritebackPolicy(
		connection
			? {
					displayName: connection.displayName,
					externalScopeKey: connection.externalScopeKey,
					itemEnabled: true,
					provider: connection.provider,
					sourceKey: connection.key,
					sourceStatus: connection.status,
				}
			: null,
		options.writebackConfig,
	);
	if (!policy.effective) {
		throw new CollectionWritebackUnavailableError(
			sourceConnectionKey,
			policy.reason,
		);
	}
	return connection!;
}

async function sourceCollectionRows(
	transaction: Transaction,
	sourceConnectionKey: string,
) {
	return transaction
		.select()
		.from(collection)
		.where(eq(collection.sourceConnectionKey, sourceConnectionKey))
		.orderBy(asc(collection.key));
}

export async function createAdminCollection(
	database: Database,
	input: unknown,
	options: CollectionMutationOptions,
) {
	const values = createCollectionInputSchema.parse(input);
	if (values.sourceConnectionKey === NATIVE_SOURCE_CONNECTION_KEY) {
		return createNativeCollection(database, {
			name: values.name,
			parentCollection: values.parentCollection,
		});
	}

	return database.transaction(async (transaction) => {
		await lockSourceCollectionMutations(
			transaction,
			values.sourceConnectionKey,
		);
		await requireSourceTarget(
			transaction,
			values.sourceConnectionKey,
			options,
		);
		const rows = await sourceCollectionRows(
			transaction,
			values.sourceConnectionKey,
		);
		assertValidCollectionParent(
			rows,
			values.sourceConnectionKey,
			null,
			values.parentCollection,
			"Choose an active collection from the same source.",
		);
		const key = await reserveCollectionIdentity(transaction, {
			sourceConnectionKey: values.sourceConnectionKey,
		});
		await lockCollectionMutation(transaction, key);
		const now = new Date();
		const [created] = await transaction
			.insert(collection)
			.values({
				key,
				name: values.name,
				parentCollection: values.parentCollection,
				sourceConnectionKey: values.sourceConnectionKey,
				sourceRecordKey: key,
				updatedAt: now,
			})
			.returning();
		await transaction.insert(collectionSourceLink).values({
			collectionKey: key,
			sourceConnectionKey: values.sourceConnectionKey,
			sourceRecordKey: key,
			writebackEnabled: true,
		});
		await markWritebackChanges(transaction, "collection", [{
			key, revision: created!.revision, dirtyFields: ["name", "parentCollection"],
		}], "upsert", now);
		await emitBranchEvents(transaction, "collection", [created!], "upsert");
		return created!;
	});
}

async function collectionSourceKey(database: Database, collectionKey: string) {
	const [identity] = await database
		.select({ sourceConnectionKey: collection.sourceConnectionKey })
		.from(collection)
		.where(eq(collection.key, collectionKey))
		.limit(1);
	if (!identity) throw new CollectionNotFoundError(collectionKey);
	return identity.sourceConnectionKey;
}

async function lockBranch(
	transaction: Transaction,
	sourceConnectionKey: string,
	collectionKey: string,
	action: "delete" | "restore",
	expectedRevision: number,
	options: CollectionMutationOptions,
) {
	await lockSourceCollectionMutations(transaction, sourceConnectionKey);
	async function readBranch() {
		const rows = await sourceCollectionRows(transaction, sourceConnectionKey);
		const current = requireCollectionRow(rows, collectionKey);
		return { rows, current };
	}
	function keysOf({ rows, current }: Awaited<ReturnType<typeof readBranch>>) {
		if (action === "delete") return [...collectionBranchKeys(rows, [collectionKey])];
		return current.deletedAt
			? collectionRestoreCohortKeys(rows, collectionKey, current.deletedAt)
			: [collectionKey];
	}

	// A restore includes only the rows deleted together. Confirm the same set
	// and order after locking, before marking any change for writeback.
	const initial = keysOf(await readBranch());
	await lockCollectionMutations(transaction, initial);
	await requireSourceWriteback(transaction, [collectionKey], options);
	const branch = await readBranch();
	assertExpectedNativeCollectionRevision(branch.current, expectedRevision);
	if (action === "restore" && !restorableDeletion(branch.current)) {
		return { ...branch, keys: [] };
	}
	const keys = keysOf(branch);
	if (keys.length !== initial.length || keys.some((key, index) => key !== initial[index])) {
		throw new CollectionValidationError(
			"The collection hierarchy changed. Reload and try again.",
		);
	}
	await requireSourceWriteback(transaction, keys, options);
	return { ...branch, keys };
}

export async function renameAdminCollection(
	database: Database,
	collectionKey: string,
	input: unknown,
	options: CollectionMutationOptions,
) {
	const values = normalizeNativeCollectionRenameInput(input);
	const sourceConnectionKey = await collectionSourceKey(database, collectionKey);
	if (sourceConnectionKey === NATIVE_SOURCE_CONNECTION_KEY) {
		return renameNativeCollection(database, collectionKey, values);
	}

	return database.transaction(async (transaction) => {
		await lockSourceCollectionMutations(transaction, sourceConnectionKey);
		await lockCollectionMutation(transaction, collectionKey);
		await requireSourceWriteback(transaction, [collectionKey], options);
		const [current] = await transaction
			.select()
			.from(collection)
			.where(eq(collection.key, collectionKey))
			.for("update")
			.limit(1);
		if (!current) throw new CollectionNotFoundError(collectionKey);
		if (current.deleted === 1) {
			throw new CollectionValidationError(
				"Restore this collection before renaming it.",
				{ name: "Deleted collections cannot be renamed." },
			);
		}
		assertExpectedNativeCollectionRevision(
			current,
			values.expectedRevision,
		);
		if (current.name === values.name) return current;

		const now = new Date();
		const [updated] = await transaction
			.update(collection)
			.set({
				name: values.name,
				revision: sql`${collection.revision} + 1`,
				updatedAt: now,
			})
			.where(eq(collection.key, collectionKey))
			.returning();
		await markWritebackChanges(transaction, "collection", [{
			key: collectionKey, revision: updated!.revision, dirtyFields: ["name"],
		}], "upsert", now);
		await emitBranchEvents(transaction, "collection", [updated!], "upsert");
		return updated!;
	});
}

export async function moveAdminCollection(
	database: Database,
	collectionKey: string,
	input: unknown,
	options: CollectionMutationOptions,
) {
	const values = normalizeNativeCollectionMoveInput(input);
	const sourceConnectionKey = await collectionSourceKey(database, collectionKey);
	if (sourceConnectionKey === NATIVE_SOURCE_CONNECTION_KEY) {
		return moveNativeCollection(database, collectionKey, values);
	}

	return database.transaction(async (transaction) => {
		await lockSourceCollectionMutations(transaction, sourceConnectionKey);
		const initialRows = await sourceCollectionRows(transaction, sourceConnectionKey);
		const targetKey =
			values.position === "root" ? null : values.targetCollection;
		await lockCollectionMutations(transaction, [
			collectionKey,
			...(targetKey ? [targetKey] : []),
		]);
		await requireSourceWriteback(transaction, [collectionKey], options);
		const rows = targetKey
			? await sourceCollectionRows(transaction, sourceConnectionKey)
			: initialRows;
		const current = requireCollectionRow(rows, collectionKey);
		if (current.deleted === 1) {
			throw new CollectionValidationError(
				"Restore this collection before moving it.",
				{ parentCollection: "Deleted collections cannot be moved." },
			);
		}
		assertExpectedNativeCollectionRevision(
			current,
			values.expectedRevision,
		);
		let parentCollection: string | null = null;
		if (values.position !== "root") {
			const target = rows.find(
				(row) =>
					row.key === values.targetCollection && row.deleted !== 1,
			);
			if (!target) {
				throw new CollectionValidationError(
					"Choose another collection position.",
					{
						targetCollection:
							"Choose an active collection from the same source.",
					},
				);
			}
			parentCollection =
				values.position === "inside"
					? target.key
					: target.parentCollection;
		}
		assertValidCollectionParent(
			rows,
			sourceConnectionKey,
			collectionKey,
			parentCollection,
			"Choose an active collection from the same source.",
		);
		if (current.parentCollection === parentCollection) {
			return {
				collection: current,
				collections: [],
				indexingCollections: [],
			};
		}

		const now = new Date();
		const [updated] = await transaction
			.update(collection)
			.set({
				parentCollection,
				revision: sql`${collection.revision} + 1`,
				updatedAt: now,
			})
			.where(eq(collection.key, collectionKey))
			.returning();
		await markWritebackChanges(transaction, "collection", [{
			key: collectionKey, revision: updated!.revision, dirtyFields: ["parentCollection"],
		}], "upsert", now);
		await emitBranchEvents(transaction, "collection", [updated!], "upsert");
		return {
			collection: updated!,
			collections: [updated!],
			indexingCollections: [updated!],
		};
	});
}

export async function deleteAdminCollection(
	database: Database,
	collectionKey: string,
	input: unknown,
	options: CollectionMutationOptions,
) {
	const values = normalizeNativeCollectionRevisionInput(input);
	const sourceConnectionKey = await collectionSourceKey(database, collectionKey);
	if (sourceConnectionKey === NATIVE_SOURCE_CONNECTION_KEY) {
		return deleteNativeCollection(database, collectionKey, values);
	}

	return database.transaction(async (transaction) => {
		const { keys } = await lockBranch(
			transaction, sourceConnectionKey, collectionKey, "delete", values.expectedRevision, options,
		);
		const now = new Date();
		const updated = await changeCollectionBranch(transaction, sourceConnectionKey, keys, "delete", now);
		await markWritebackChanges(transaction, "collection", updated.map(({ key, revision }) => ({
			key, revision, dirtyFields: ["deleted"],
		})), "delete", now);
		await emitBranchEvents(transaction, "collection", updated, "delete");
		return updated;
	});
}

export async function restoreAdminCollection(
	database: Database,
	collectionKey: string,
	input: unknown,
	options: CollectionMutationOptions,
) {
	const values = normalizeNativeCollectionRevisionInput(input);
	const sourceConnectionKey = await collectionSourceKey(database, collectionKey);
	if (sourceConnectionKey === NATIVE_SOURCE_CONNECTION_KEY) {
		const result = await restoreNativeCollection(
			database,
			collectionKey,
			values,
		);
		return { ...result, indexingItems: [] };
	}

	return database.transaction(async (transaction) => {
		const { current, rows, keys: cohortKeys } = await lockBranch(
			transaction, sourceConnectionKey, collectionKey, "restore", values.expectedRevision, options,
		);
		if (cohortKeys.length === 0) {
			return { collection: current, collections: [], indexingItems: [] };
		}
		const parentCollection = restoredParent(rows, current.parentCollection);
		const now = new Date();
		const restored = await changeCollectionBranch(transaction, sourceConnectionKey, cohortKeys, "restore", now);
		let restoredRoot = restored.find(({ key }) => key === collectionKey)!;
		if (restoredRoot.parentCollection !== parentCollection) {
			[restoredRoot] = await transaction
				.update(collection)
				.set({ parentCollection, updatedAt: now })
				.where(eq(collection.key, collectionKey))
				.returning();
			const rootIndex = restored.findIndex(
				({ key }) => key === collectionKey,
			);
			restored[rootIndex] = restoredRoot!;
		}
		await markWritebackChanges(transaction, "collection", restored.map(row => ({
			key: row.key,
			revision: row.revision,
			dirtyFields: row.key === collectionKey && row.parentCollection !== current.parentCollection
				? ["deleted", "parentCollection"]
				: ["deleted"],
		})), "upsert", now);
		const memberCandidates = await transaction
			.selectDistinct({ key: item.key })
			.from(itemToCollection)
			.innerJoin(item, eq(item.key, itemToCollection.itemKey))
			.innerJoin(
				itemSourceLink,
				and(
					eq(itemSourceLink.itemKey, item.key),
					eq(itemSourceLink.sourceConnectionKey, sourceConnectionKey),
				),
			)
			.where(
				and(
					matchesItemKeys(itemToCollection.collectionKey, cohortKeys),
					eq(item.deleted, 0),
				),
			)
			.orderBy(item.key);
		const memberKeys = memberCandidates.map(({ key }) => key);
		await lockItemMutations(transaction, memberKeys);
		const lockedMembers = memberKeys.length === 0 ? [] : await transaction
			.select({ key: item.key, revision: item.revision })
			.from(item)
			.where(and(matchesItemKeys(item.key, memberKeys), eq(item.deleted, 0)))
			.orderBy(item.key)
			.for("update");
		const previous = new Map(lockedMembers.map(row => [row.key, row.revision]));
		const indexingItems = !previous.size ? [] : await transaction
			.update(item)
			.set({ revision: sql`${item.revision} + 1`, updatedAt: now })
			.where(matchesItemKeys(item.key, [...previous.keys()]))
			.returning({ key: item.key, revision: item.revision });
		await advanceOpenItemDraftBaseRevisions(transaction, indexingItems.map(row => ({
			...row, previousRevision: previous.get(row.key)!,
		})));
		await markWritebackChanges(transaction, "item", indexingItems.map(row => ({
			...row, dirtyFields: [], dirtyFieldsBySource: { [sourceConnectionKey]: ["collections"] },
		})), "upsert", now);
		await emitBranchEvents(transaction, "item", indexingItems, "upsert");
		await emitBranchEvents(transaction, "collection", restored, "upsert");
		return {
			collection: restoredRoot!,
			collections: restored,
			indexingItems,
		};
	});
}
