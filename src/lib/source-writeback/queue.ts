import { LIBRARY_OWNED_PAYLOAD_FIELDS } from "@/lib/admin/item-fields";
import {
	collectionSourceLink,
	itemSourceLink,
	sourceConnection,
	sourceWritebackJob,
	type SourceWritebackOperation,
} from "@opendeved/evidence-library-core";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";

import type { Database } from "@/db/database-schema";
import { matchesItemKeys, recordKeyArray, uniqueRecordKeys } from "@/db/record-queries";
import { chunkValues } from "@/lib/chunk-values";
import { item } from "@/db/schema/tables/item";
import { enqueueItemSearchReprojections } from "@/lib/publication/queue";
import { editableItemDatabaseFields } from "@/lib/admin/item-draft-patch";

import {
	configuredWritebackSourceKeys,
	WRITEBACK_SUPPORTED_PROVIDERS,
	type SourceWritebackConfiguration,
} from "./policy";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export class SourceWritebackTargetKeyCollisionError extends Error {
	constructor(itemKey: string, sourceConnectionKey: string) {
		super(
			`Canonical item key ${itemKey} is already used by another record in writeback target ${sourceConnectionKey}`,
		);
		this.name = "SourceWritebackTargetKeyCollisionError";
	}
}

type WritebackTargetKey = {
	canonicalRevision: number;
	entity: "collection" | "item";
	entityKey: string;
	operation: SourceWritebackOperation;
	sourceConnectionKey: string;
};

export function sourceWritebackIdempotencyKey({
	canonicalRevision,
	entityKey,
	entity,
	operation,
	sourceConnectionKey,
}: WritebackTargetKey) {
	return [
		"source-writeback",
		sourceConnectionKey,
		entity,
		entityKey,
		canonicalRevision,
		operation,
	].join(":");
}

type WritebackJob = WritebackTargetKey & {
	dirtyFields: readonly string[];
};

function fieldNames(fields: readonly string[]) {
	return [...new Set(fields)].sort();
}

export async function enqueueWritebackJobs(
	transaction: Transaction,
	jobs: readonly WritebackJob[],
) {
	for (const batch of chunkValues(jobs, 1_000)) {
		await transaction.execute(sql`
			insert into ${sourceWritebackJob} (
				"itemKey", "collectionKey", "sourceConnectionKey", "operation",
				"canonicalRevision", "dirtyFields", "idempotencyKey"
			)
			select * from unnest(
				${sql.param(batch.map(job => job.entity === "item" ? job.entityKey : null))}::varchar[],
				${sql.param(batch.map(job => job.entity === "collection" ? job.entityKey : null))}::varchar[],
				${recordKeyArray(batch.map(job => job.sourceConnectionKey))},
				${sql.param(batch.map(job => job.operation))}::text[],
				${sql.param(batch.map(job => job.canonicalRevision))}::bigint[],
				${sql.param(batch.map(job => JSON.stringify(fieldNames(job.dirtyFields))))}::jsonb[],
				${recordKeyArray(batch.map(sourceWritebackIdempotencyKey))}
			)
			on conflict do nothing
		`);
	}
}

type FieldsBySource = Readonly<Record<string, readonly string[] | undefined>>;
type Change = {
	key: string;
	revision: number;
	dirtyFields: readonly string[];
	dirtyFieldsBySource?: FieldsBySource;
};

type WritebackLink = {
	key: string;
	source: string;
	dirtyFields: string[];
	enabled: boolean;
};

function pendingChanges(entity: WritebackTargetKey["entity"], changes: readonly Change[]) {
	return changes.flatMap(change => {
		const dirtyFields = entity === "item"
			? change.dirtyFields.filter(field => !LIBRARY_OWNED_PAYLOAD_FIELDS.has(field))
			: change.dirtyFields;
		if (!dirtyFields.length && !Object.keys(change.dirtyFieldsBySource ?? {}).length) return [];
		return [{ ...change, dirtyFields }];
	});
}

function changesForLinks(
	entity: WritebackTargetKey["entity"],
	changes: readonly Change[],
	links: WritebackLink[],
	operation: SourceWritebackOperation,
) {
	const byKey = Map.groupBy(links, link => link.key);
	const edits: WritebackJob[] = [];
	const jobs: WritebackJob[] = [];
	for (const change of changes) {
		const common = change.dirtyFields;
		for (const link of byKey.get(change.key) ?? []) {
			const specific = change.dirtyFieldsBySource?.[link.source] ?? [];
			if (!common.length && !specific.length) continue;
			const edit = {
				canonicalRevision: change.revision,
				entity,
				entityKey: change.key,
				sourceConnectionKey: link.source,
				dirtyFields: fieldNames([...link.dirtyFields, ...common, ...specific]),
				operation,
			};
			edits.push(edit);
			if (link.enabled) jobs.push(edit);
		}
	}
	return { edits, jobs };
}

/** Callers hold the canonical mutation locks. Lock links in key
 * order per batch, then queue in edit order. Disabled links retain changes without a job. */
export async function markWritebackChanges(
	transaction: Transaction,
	entity: WritebackTargetKey["entity"],
	changes: readonly Change[],
	operation: SourceWritebackOperation,
	updatedAt: Date,
) {
	uniqueRecordKeys(changes.map(change => change.key));
	const table = entity === "item" ? itemSourceLink : collectionSourceLink;
	const key = entity === "item" ? itemSourceLink.itemKey : collectionSourceLink.collectionKey;
	for (const batch of chunkValues(pendingChanges(entity, changes), 1_000)) {
		const links = await transaction
			.select({
				key,
				source: table.sourceConnectionKey,
				dirtyFields: table.dirtyFields,
				enabled: table.writebackEnabled,
			})
			.from(table)
			.where(matchesItemKeys(key, batch.map(change => change.key)))
			.orderBy(key, table.sourceConnectionKey)
			.for("update");
		const { edits, jobs } = changesForLinks(entity, batch, links, operation);
		if (!edits.length) continue;
		await transaction.execute(sql`
			update ${table}
			set "dirtyFields" = changed.fields::jsonb, "updatedAt" = ${updatedAt}
			from unnest(
				${recordKeyArray(edits.map(e => e.entityKey))},
				${recordKeyArray(edits.map(e => e.sourceConnectionKey))},
				${sql.param(edits.map(e => JSON.stringify(e.dirtyFields)))}::text[]
			) as changed(key, source, fields)
			where ${key} = changed.key and ${table.sourceConnectionKey} = changed.source
		`);
		await enqueueWritebackJobs(transaction, jobs);
	}
}

export function markItemWritebackDirty(
	transaction: Transaction,
	edit: {
		canonicalRevision: number;
		dirtyFields: readonly string[];
		dirtyFieldsBySource?: FieldsBySource;
		itemKey: string;
		updatedAt: Date;
	},
) {
	return markWritebackChanges(transaction, "item", [{
		key: edit.itemKey,
		revision: edit.canonicalRevision,
		dirtyFields: edit.dirtyFields,
		dirtyFieldsBySource: edit.dirtyFieldsBySource,
	}], "upsert", edit.updatedAt);
}

// Any API that changes a link from writebackEnabled=false to true must enqueue
// an upsert for the link's retained dirtyFields. Disabled links deliberately
// keep those fields after their older jobs are superseded.

export class SourceWritebackUnknownSourceError extends Error {
	constructor(readonly sourceKeys: readonly string[]) {
		super(
			`These sources cannot receive writeback for this record: ${sourceKeys.join(", ")}`,
		);
		this.name = "SourceWritebackUnknownSourceError";
	}
}

/**
 * Works out how a record's source links must change so that exactly the
 * given sources are enabled. Links are never deleted; unselected sources are
 * only disabled so their history and remote copy stay.
 */
export function planItemWritebackLinkChanges({
	allowedSourceKeys,
	existingLinks,
	sourceKeys,
}: {
	allowedSourceKeys: ReadonlySet<string>;
	existingLinks: readonly {
		sourceConnectionKey: string;
		writebackEnabled: boolean;
	}[];
	sourceKeys: readonly string[];
}) {
	const wanted = [...new Set(sourceKeys)];
	const invalid = wanted.filter((key) => !allowedSourceKeys.has(key));
	const enabled = wanted.filter((key) => allowedSourceKeys.has(key));
	const enabledSet = new Set(enabled);
	const existingByKey = new Map(
		existingLinks.map((link) => [link.sourceConnectionKey, link] as const),
	);
	const insert = enabled.filter((key) => !existingByKey.has(key));
	const enable = enabled.filter((key) => {
		const link = existingByKey.get(key);
		return link !== undefined && !link.writebackEnabled;
	});
	const disable = existingLinks
		.filter(
			(link) =>
				link.writebackEnabled && !enabledSet.has(link.sourceConnectionKey),
		)
		.map((link) => link.sourceConnectionKey);
	return {
		disable,
		enable,
		enabled,
		insert,
		invalid,
		newlyEnabled: enabled.filter(
			(key) => insert.includes(key) || enable.includes(key),
		),
	};
}

async function allowedWritebackSourceKeys(
	transaction: Transaction,
	configuration: SourceWritebackConfiguration,
) {
	const configured = configuredWritebackSourceKeys(configuration);
	const rows = await transaction
		.select({ key: sourceConnection.key, provider: sourceConnection.provider })
		.from(sourceConnection)
		.where(ne(sourceConnection.status, "removed"))
		.for("key share");
	return new Set(
		rows
			.filter(
				(row) =>
					configured.has(row.key) &&
					WRITEBACK_SUPPORTED_PROVIDERS.some(
						(provider) => provider === row.provider,
					),
			)
			.map((row) => row.key),
	);
}

async function applyItemWritebackLinkPlan(
	transaction: Transaction,
	itemKey: string,
	plan: ReturnType<typeof planItemWritebackLinkChanges>,
) {
	if (plan.invalid.length > 0) {
		throw new SourceWritebackUnknownSourceError(plan.invalid);
	}
	for (const sourceConnectionKey of plan.insert) {
		const [inserted] = await transaction
			.insert(itemSourceLink)
			.values({
				itemKey,
				sourceConnectionKey,
				sourceRecordKey: itemKey,
				writebackEnabled: true,
			})
			.onConflictDoNothing()
			.returning({ itemKey: itemSourceLink.itemKey });
		if (!inserted) {
			throw new SourceWritebackTargetKeyCollisionError(
				itemKey,
				sourceConnectionKey,
			);
		}
	}
	if (plan.insert.length > 0) {
		// The record is in a new source now, which readers filter by, so it is searched again.
		const [record] = await transaction
			.select({ itemKey: item.key, revision: item.revision })
			.from(item)
			.where(eq(item.key, itemKey));
		if (record) await enqueueItemSearchReprojections(transaction, [record], new Date());
	}
	if (plan.enable.length > 0) {
		// A source that already holds a copy must be checked for changes made
		// while this link was paused, before anything is sent to it. The check
		// is bound to this exact moment so an older check cannot answer for it.
		const enabledAt = new Date();
		await transaction
			.update(itemSourceLink)
			.set({
				remoteCheckRequestedAt: sql`CASE WHEN ${itemSourceLink.remoteVersion} IS NOT NULL THEN ${enabledAt.toISOString()}::timestamptz ELSE NULL END`,
				updatedAt: enabledAt,
				writebackEnabled: true,
			})
			.where(
				and(
					eq(itemSourceLink.itemKey, itemKey),
					inArray(itemSourceLink.sourceConnectionKey, plan.enable),
				),
			);
	}
	if (plan.disable.length > 0) {
		await transaction
			.update(itemSourceLink)
			.set({
				conflictRemoteVersion: null,
				remoteCheckRequestedAt: null,
				updatedAt: new Date(),
				writebackEnabled: false,
			})
			.where(
				and(
					eq(itemSourceLink.itemKey, itemKey),
					inArray(itemSourceLink.sourceConnectionKey, plan.disable),
				),
			);
	}
	return { enabled: plan.enabled, newlyEnabled: plan.newlyEnabled };
}

async function lockedItemWritebackLinks(
	transaction: Transaction,
	keys: readonly string[],
) {
	return transaction
		.select({
			itemKey: itemSourceLink.itemKey,
			sourceConnectionKey: itemSourceLink.sourceConnectionKey,
			writebackEnabled: itemSourceLink.writebackEnabled,
		})
		.from(itemSourceLink)
		.where(matchesItemKeys(itemSourceLink.itemKey, keys))
		.orderBy(itemSourceLink.itemKey, itemSourceLink.sourceConnectionKey)
		.for("update");
}

/**
 * Makes exactly `sourceKeys` the enabled writeback sources for one record.
 *
 * A new link uses the record's own key as the remote key. Unselected links
 * are disabled, never deleted. The caller must hold the record's mutation
 * lock and, when the record is published, enqueue a writeback for every
 * `newlyEnabled` source.
 */
export async function ensureItemWritebackLinks(
	transaction: Transaction,
	{
		configuration,
		itemKey,
		sourceKeys,
	}: {
		configuration: SourceWritebackConfiguration;
		itemKey: string;
		sourceKeys: readonly string[];
	},
) {
	const [allowed, existingLinks] = await Promise.all([
		allowedWritebackSourceKeys(transaction, configuration),
		lockedItemWritebackLinks(transaction, [itemKey]),
	]);
	return applyItemWritebackLinkPlan(
		transaction,
		itemKey,
		planItemWritebackLinkChanges({
			allowedSourceKeys: allowed,
			existingLinks,
			sourceKeys,
		}),
	);
}

/** A parent has already passed the source checks. Read its selection once and
 * lock every child's links in the same order before changing any of them. */
async function inheritWritebackLinks(transaction: Transaction, parentItemKey: string, keys: string[]) {
	const [sourceKeys, links] = await Promise.all([
		resolveChildWritebackSourceKeys(transaction, parentItemKey),
		lockedItemWritebackLinks(transaction, keys),
	]);
	const allowedSourceKeys = new Set(sourceKeys);
	const byChild = Map.groupBy(links, link => link.itemKey);
	const changed: { itemKey: string; newlyEnabled: string[] }[] = [];
	for (const itemKey of keys) {
		const plan = planItemWritebackLinkChanges({
			allowedSourceKeys,
			existingLinks: byChild.get(itemKey) ?? [],
			sourceKeys,
		});
		const { newlyEnabled } = await applyItemWritebackLinkPlan(transaction, itemKey, plan);
		if (newlyEnabled.length) changed.push({ itemKey, newlyEnabled });
	}
	return { enabled: sourceKeys, changed };
}

/** A single attachment or note follows its parent on publication. */
export async function applyParentWritebackLinks(
	transaction: Transaction,
	{ itemKey, parentItemKey }: { itemKey: string; parentItemKey: string },
) {
	const { enabled, changed } = await inheritWritebackLinks(transaction, parentItemKey, [itemKey]);
	return { enabled, newlyEnabled: changed[0]?.newlyEnabled ?? [] };
}

/**
 * The fields a source receives when the whole record is sent to it: every
 * editable field plus tags, so empty local fields clear stale remote values.
 * The item type is not named because that would mean a type change. The
 * provider mapper skips fields the item type does not have when they are
 * empty locally.
 */
export function fullItemWritebackFields() {
	return [
		...editableItemDatabaseFields
			.filter((field) => field !== "itemType" && !LIBRARY_OWNED_PAYLOAD_FIELDS.has(field)),
		"tags",
	];
}

/**
 * Sends the whole current record to sources that were just enabled for it.
 * Used when a published record gains a source outside a normal publish, or
 * when a publish changes nothing else. Unpublished records are skipped.
 */
export async function enqueueFullWritebackForSources(
	transaction: Transaction,
	{
		itemKey,
		sourceKeys,
		updatedAt = new Date(),
	}: {
		itemKey: string;
		sourceKeys: readonly string[];
		updatedAt?: Date;
	},
) {
	if (sourceKeys.length === 0) return;
	const [row] = await transaction
		.select({ deleted: item.deleted, revision: item.revision })
		.from(item)
		.where(eq(item.key, itemKey))
		.limit(1);
	if (!row || row.deleted === 1) return;
	const fields = fullItemWritebackFields();
	await markItemWritebackDirty(transaction, {
		canonicalRevision: row.revision,
		dirtyFields: [],
		dirtyFieldsBySource: Object.fromEntries(
			sourceKeys.map((sourceKey) => [sourceKey, fields]),
		),
		itemKey,
		updatedAt,
	});
	// A job for this revision may already exist: run, superseded, dead, or
	// still pending with only a few fields. Its idempotency key blocks a second
	// insert, so make that job carry the whole record and be runnable again.
	// A job a worker is running right now is left alone: the fields stay dirty
	// on the link and the worker re-arms the job for them when it finishes.
	for (const sourceConnectionKey of sourceKeys) {
		await transaction
			.update(sourceWritebackJob)
			.set({
				attempts: 0,
				deadLetteredAt: null,
				dirtyFields: fields,
				lastError: null,
				nextAttemptAt: updatedAt,
				processedAt: null,
				superseded: false,
			})
			.where(
				and(
					eq(sourceWritebackJob.itemKey, itemKey),
					eq(sourceWritebackJob.sourceConnectionKey, sourceConnectionKey),
					eq(sourceWritebackJob.canonicalRevision, row.revision),
					eq(sourceWritebackJob.operation, "upsert"),
					or(
						isNull(sourceWritebackJob.leaseOwner),
						sql`${sourceWritebackJob.leaseExpiresAt} <= ${updatedAt}`,
					),
				),
			);
	}
}

/** The sources a parent record currently sends to; children copy this. */
export async function resolveChildWritebackSourceKeys(
	transaction: Transaction,
	parentItemKey: string,
) {
	const links = await transaction
		.select({ sourceConnectionKey: itemSourceLink.sourceConnectionKey })
		.from(itemSourceLink)
		.where(
			and(
				eq(itemSourceLink.itemKey, parentItemKey),
				eq(itemSourceLink.writebackEnabled, true),
			),
		);
	return links.map((link) => link.sourceConnectionKey);
}

/** Keep sibling jobs in key order across edits, independent of physical row order. */
export async function childItemKeys(
	executor: Database | Transaction,
	parentItemKey: string,
) {
	const children = await executor
		.select({ key: item.key })
		.from(item)
		.where(eq(item.parentItem, parentItemKey))
		.orderBy(item.key);
	return children.map((child) => child.key);
}

/**
 * Applies the parent's selection to every child record (attachments and
 * notes) so they always follow the parent. Returns the child keys whose
 * enabled sources changed, with the sources that became newly enabled.
 *
 * The caller must already hold the mutation locks of the parent and its
 * children (`lockItemMutations([parent, ...childItemKeys])`), so a child
 * publish running at the same time cannot copy a selection that is about
 * to change.
 */
export async function cascadeChildWritebackLinks(
	transaction: Transaction,
	parentItemKey: string,
) {
	const keys = await childItemKeys(transaction, parentItemKey);
	if (!keys.length) return [];
	return (await inheritWritebackLinks(transaction, parentItemKey, keys)).changed;
}
