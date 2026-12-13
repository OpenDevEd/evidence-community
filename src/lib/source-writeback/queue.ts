import { LIBRARY_OWNED_PAYLOAD_FIELDS } from "@/lib/admin/item-fields";
import {
	collectionSourceLink,
	itemSourceLink,
	sourceConnection,
	sourceWritebackJob,
	type SourceWritebackOperation,
} from "@opendeved/evidence-library-core";
import { and, eq, ne, sql } from "drizzle-orm";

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

type QueuedEdit = WritebackJob & { existingOnly?: boolean };

type FullSend = {
	jobJson: string;
	linkFields: string[];
	linkJson: string;
	at: Date;
};

export function enqueueWritebackJobs(transaction: Transaction, jobs: readonly WritebackJob[]) {
	return writeJobs(transaction, jobs);
}

async function writeJobs(
	transaction: Transaction,
	jobs: readonly QueuedEdit[],
	full?: FullSend,
) {
	// Sending the whole record also reopens a failed, superseded or completed job
	// for the same revision. A running worker will re-arm its own job from the link.
	const conflict = full ? sql`
		on conflict ("itemKey", "sourceConnectionKey", "canonicalRevision", operation) where "itemKey" is not null
		do update set attempts = 0, "deadLetteredAt" = null, "dirtyFields" = excluded."dirtyFields",
			"lastError" = null, "nextAttemptAt" = excluded."nextAttemptAt", "processedAt" = null, superseded = false
		where job."leaseOwner" is null or job."leaseExpiresAt" <= excluded."nextAttemptAt"
	` : sql`on conflict do nothing`;
	for (const batch of chunkValues(jobs, 1_000)) {
		// Keeping the local copy in a conflict can reset a job on a paused
		// link, but cannot start a new one there.
		const paused = batch.filter(job => job.existingOnly).map(sourceWritebackIdempotencyKey);
		const existing = paused.length ? sql`
			where token <> all(${recordKeyArray(paused)}) or exists (
				select 1 from ${sourceWritebackJob} old
				where old."itemKey" = pending.item_key and old."sourceConnectionKey" = pending.source
					and old."canonicalRevision" = pending.revision and old.operation = pending.op
			)
		` : sql``;
		await transaction.execute(sql`
			insert into ${sourceWritebackJob} as job (
				"itemKey", "collectionKey", "sourceConnectionKey", "operation",
				"canonicalRevision", "dirtyFields", "idempotencyKey", "nextAttemptAt"
			)
			select item_key, collection_key, source, op, revision,
				${full ? sql`${full.jobJson}::jsonb` : sql`fields`}, token, ${full?.at ?? sql`now()`}
			from unnest(
				${sql.param(batch.map(job => job.entity === "item" ? job.entityKey : null))}::varchar[],
				${sql.param(batch.map(job => job.entity === "collection" ? job.entityKey : null))}::varchar[],
				${recordKeyArray(batch.map(job => job.sourceConnectionKey))},
				${sql.param(batch.map(job => job.operation))}::text[],
				${sql.param(batch.map(job => job.canonicalRevision))}::bigint[],
				${sql.param(full ? [] : batch.map(job => JSON.stringify(fieldNames(job.dirtyFields))))}::jsonb[],
				${recordKeyArray(batch.map(sourceWritebackIdempotencyKey))}
			) with ordinality as pending(item_key, collection_key, source, op, revision, fields, token, position)
			${existing}
			order by position
			${conflict}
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

function fieldsForLink(link: WritebackLink, change: Change, full?: FullSend) {
	const common = change.dirtyFields;
	const specific = change.dirtyFieldsBySource?.[link.source] ?? [];
	if (!common.length && !specific.length) return;
	// Reuse the sorted list so a batch can bind it once for all such links.
	if (!link.dirtyFields.length && !common.length && specific === full?.linkFields) return specific;
	return fieldNames([...link.dirtyFields, ...common, ...specific]);
}

function changesForLinks(
	entity: WritebackTargetKey["entity"],
	changes: readonly Change[],
	links: WritebackLink[],
	operation: SourceWritebackOperation,
	full?: FullSend,
) {
	const byKey = Map.groupBy(links, link => link.key);
	const edits: WritebackJob[] = [];
	const jobs: QueuedEdit[] = [];
	for (const change of changes) {
		for (const link of byKey.get(change.key) ?? []) {
			const dirtyFields = fieldsForLink(link, change, full);
			if (!dirtyFields) continue;
			const edit = {
				canonicalRevision: change.revision,
				entity,
				entityKey: change.key,
				sourceConnectionKey: link.source,
				dirtyFields,
				operation,
			};
			edits.push(edit);
			if (link.enabled) jobs.push(edit);
			else if (full) jobs.push({ ...edit, existingOnly: true });
		}
	}
	return { edits, jobs };
}

/** Callers hold the canonical mutation locks. Lock links in key
 * order per batch, then queue in edit order. Disabled links retain changes without a job. */
export function markWritebackChanges(
	transaction: Transaction,
	entity: WritebackTargetKey["entity"],
	changes: readonly Change[],
	operation: SourceWritebackOperation,
	updatedAt: Date,
) {
	return writeChanges(transaction, entity, changes, operation, updatedAt);
}

async function writeChanges(
	transaction: Transaction,
	entity: WritebackTargetKey["entity"],
	changes: readonly Change[],
	operation: SourceWritebackOperation,
	updatedAt: Date,
	whole?: { fields: string[]; linkFields: string[] },
) {
	const full = whole && {
		jobJson: JSON.stringify(whole.fields),
		linkFields: whole.linkFields,
		linkJson: JSON.stringify(whole.linkFields),
		at: updatedAt,
	};
	uniqueRecordKeys(changes.map(change => change.key));
	const table = entity === "item" ? itemSourceLink : collectionSourceLink;
	const key = entity === "item" ? itemSourceLink.itemKey : collectionSourceLink.collectionKey;
	for (const batch of chunkValues(pendingChanges(entity, changes), 1_000)) {
		const links = await transaction
			.select({
				key,
				source: table.sourceConnectionKey,
				// A whole-record send already includes these fields. Only read back
				// a different list, which may also include pending collection changes.
				dirtyFields: full
					? sql<string[]>`case when ${table.dirtyFields} = ${full.linkJson}::jsonb then '[]'::jsonb else ${table.dirtyFields} end`
					: table.dirtyFields,
				enabled: table.writebackEnabled,
			})
			.from(table)
			.where(matchesItemKeys(key, batch.map(change => change.key)))
			.orderBy(key, table.sourceConnectionKey)
			.for("update");
		const { edits, jobs } = changesForLinks(entity, batch, links, operation, full);
		if (!edits.length) continue;
		const lists = edits.map(edit =>
			edit.dirtyFields === full?.linkFields ? null : JSON.stringify(edit.dirtyFields),
		);
		await transaction.execute(sql`
			update ${table}
			set "dirtyFields" = coalesce(changed.fields::jsonb, ${full?.linkJson ?? null}::jsonb), "updatedAt" = ${updatedAt}
			from unnest(
				${recordKeyArray(edits.map(e => e.entityKey))},
				${recordKeyArray(edits.map(e => e.sourceConnectionKey))},
				${sql.param(lists)}::text[]
			) as changed(key, source, fields)
			where ${key} = changed.key and ${table.sourceConnectionKey} = changed.source
		`);
		await writeJobs(transaction, jobs, full);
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

type ExistingLink = {
	sourceConnectionKey: string;
	writebackEnabled: boolean;
};

function linkChanges(links: readonly ExistingLink[], enabled: ReadonlySet<string>) {
	const existing = new Map<string, boolean>();
	const disable: string[] = [];
	for (const { sourceConnectionKey: key, writebackEnabled } of links) {
		existing.set(key, writebackEnabled);
		if (writebackEnabled && !enabled.has(key)) disable.push(key);
	}
	const insert: string[] = [];
	const enable: string[] = [];
	const newlyEnabled: string[] = [];
	for (const key of enabled) {
		const active = existing.get(key);
		if (active) continue;
		newlyEnabled.push(key);
		if (active === undefined) insert.push(key);
		else enable.push(key);
	}
	return { disable, enable, insert, newlyEnabled };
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
	existingLinks: readonly ExistingLink[];
	sourceKeys: readonly string[];
}) {
	const wanted = [...new Set(sourceKeys)];
	const invalid = wanted.filter((key) => !allowedSourceKeys.has(key));
	const enabled = wanted.filter((key) => allowedSourceKeys.has(key));
	return { enabled, invalid, ...linkChanges(existingLinks, new Set(enabled)) };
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

type ItemTarget = { itemKey: string; source: string };
type EnabledSources = { itemKey: string; newlyEnabled: readonly string[] };

function targetPairs(batch: readonly ItemTarget[]) {
	return sql`${recordKeyArray(batch.map(link => link.itemKey))}, ${recordKeyArray(batch.map(link => link.source))}`;
}

async function addItemTargets(transaction: Transaction, insert: ItemTarget[]) {
	for (const batch of chunkValues(insert, 1_000)) {
		const result = await transaction.execute<ItemTarget>(sql`
			insert into ${itemSourceLink} ("itemKey", "sourceConnectionKey", "sourceRecordKey", "writebackEnabled")
			select key, source, key, true from unnest(${targetPairs(batch)}) as added(key, source)
			on conflict do nothing
			returning "itemKey", "sourceConnectionKey" as source
		`);
		if (result.rows.length === batch.length) continue;
		const added = Map.groupBy(result.rows, row => row.itemKey);
		for (const { itemKey, source } of batch) {
			if (!added.get(itemKey)?.some(row => row.source === source)) {
				throw new SourceWritebackTargetKeyCollisionError(itemKey, source);
			}
		}
	}
	// Readers can filter by the new source. A record gaining several sources
	// needs only one search update, and a draft has no published revision yet.
	const keys = [...new Set(insert.map(link => link.itemKey))];
	const records = await transaction
		.select({ itemKey: item.key, revision: item.revision })
		.from(item)
		.where(matchesItemKeys(item.key, keys));
	await enqueueItemSearchReprojections(transaction, records, new Date());
}

type ItemLinkPlan = ReturnType<typeof linkChanges> & { itemKey: string };

async function applyItemWritebackLinkPlans(transaction: Transaction, plans: ItemLinkPlan[]) {
	const insert: ItemTarget[] = [];
	const toggle: (ItemTarget & { enabled: boolean })[] = [];
	for (const { itemKey, insert: added, enable, disable } of plans) {
		for (const source of added) insert.push({ itemKey, source });
		for (const source of enable) toggle.push({ itemKey, source, enabled: true });
		for (const source of disable) toggle.push({ itemKey, source, enabled: false });
	}
	if (insert.length) await addItemTargets(transaction, insert);
	if (!toggle.length) return;
	// Recheck an existing remote copy for edits made while paused. Bind the
	// request to this change so a check from before it cannot clear the request.
	const now = new Date().toISOString();
	for (const batch of chunkValues(toggle, 1_000)) {
		await transaction.execute(sql`
			update ${itemSourceLink} as link
			set "writebackEnabled" = target.enabled,
				"updatedAt" = ${now}::timestamptz,
				"conflictRemoteVersion" = case when target.enabled then link."conflictRemoteVersion" end,
				"remoteCheckRequestedAt" = case when target.enabled and link."remoteVersion" is not null
					then ${now}::timestamptz end
			from unnest(${targetPairs(batch)}, ${sql.param(batch.map(link => link.enabled))}::boolean[])
				as target(key, source, enabled)
			where link."itemKey" = target.key and link."sourceConnectionKey" = target.source
		`);
	}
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
	const plan = planItemWritebackLinkChanges({ allowedSourceKeys: allowed, existingLinks, sourceKeys });
	if (plan.invalid.length) throw new SourceWritebackUnknownSourceError(plan.invalid);
	await applyItemWritebackLinkPlans(transaction, [{ itemKey, ...plan }]);
	return { enabled: plan.enabled, newlyEnabled: plan.newlyEnabled };
}

/** A parent has already passed the source checks. Read its selection once and
 * lock every child's links in the same order before changing any of them. */
async function inheritWritebackLinks(transaction: Transaction, parentItemKey: string, keys: string[]) {
	const [sourceKeys, links] = await Promise.all([
		resolveChildWritebackSourceKeys(transaction, parentItemKey),
		lockedItemWritebackLinks(transaction, keys),
	]);
	const enabled = new Set(sourceKeys);
	const byChild = Map.groupBy(links, link => link.itemKey);
	const plans: ItemLinkPlan[] = [];
	const changed: EnabledSources[] = [];
	for (const itemKey of keys) {
		const plan = linkChanges(byChild.get(itemKey) ?? [], enabled);
		if (!plan.disable.length && !plan.newlyEnabled.length) continue;
		plans.push({ itemKey, ...plan });
		if (plan.newlyEnabled.length) changed.push({ itemKey, newlyEnabled: plan.newlyEnabled });
	}
	await applyItemWritebackLinkPlans(transaction, plans);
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
	selections: readonly EnabledSources[],
	updatedAt: Date,
) {
	const changed = selections.filter(selection => selection.newlyEnabled.length);
	if (!changed.length) return;
	const fields = fullItemWritebackFields();
	// Links keep the sorted union with any outstanding edits. Every new job
	// takes the fields in the existing whole-record order, once per batch.
	const linkFields = fieldNames(fields);
	const records = await transaction
		.select({ key: item.key, deleted: item.deleted, revision: item.revision })
		.from(item)
		.where(matchesItemKeys(item.key, changed.map(row => row.itemKey)));
	const revisions = new Map(records.filter(row => row.deleted !== 1).map(row => [row.key, row.revision]));
	const changes: Change[] = [];
	for (const { itemKey, newlyEnabled } of changed) {
		const revision = revisions.get(itemKey);
		if (revision === undefined) continue;
		changes.push({
			key: itemKey,
			revision,
			dirtyFields: [],
			dirtyFieldsBySource: Object.fromEntries(newlyEnabled.map(source => [source, linkFields])),
		});
	}
	await writeChanges(transaction, "item", changes, "upsert", updatedAt, { fields, linkFields });
}

/** Children copy the sources their parent sends to. */
async function resolveChildWritebackSourceKeys(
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
