import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";

import { replaceSourcePairs, type SourcePair } from "./source-pairs";
import { matchesItemKeys, prepareSingleRecord } from "@/db/record-queries";
import { noHiddenTag } from "@/lib/public-item-visibility";
import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { item } from "@/db/schema/tables/item";
import {
	itemLink,
	type ItemLinkKind,
	MANUAL_ITEM_LINK_ORIGIN,
	SOURCE_ITEM_LINK_ORIGIN_PREFIX,
} from "@/db/schema/tables/itemLink";

type Executor = Database | DatabaseTransaction;

export type ItemLinkRow = typeof itemLink.$inferSelect;

export type PublicItemLinks = {
	cites: string[];
	citedBy: string[];
	related: string[];
};

export function sourceItemLinkOrigin(sourceConnectionKey: string) {
	return `${SOURCE_ITEM_LINK_ORIGIN_PREFIX}${sourceConnectionKey}`;
}

export function isManualItemLinkOrigin(origin: string) {
	return origin === MANUAL_ITEM_LINK_ORIGIN;
}

/** Links that start at `key`, oldest first. */
export async function getOutgoingLinks(
	db: Executor,
	key: string,
	options: { kind?: ItemLinkKind } = {},
): Promise<ItemLinkRow[]> {
	return db
		.select()
		.from(itemLink)
		.where(
			options.kind
				? and(
						eq(itemLink.fromKey, key),
						eq(itemLink.kind, options.kind),
					)
				: eq(itemLink.fromKey, key),
		)
		.orderBy(asc(itemLink.createdAt), asc(itemLink.toKey));
}

/** Links that point at `key`, oldest first. */
export async function getIncomingLinks(
	db: Executor,
	key: string,
	options: { kind?: ItemLinkKind } = {},
): Promise<ItemLinkRow[]> {
	return db
		.select()
		.from(itemLink)
		.where(
			options.kind
				? and(eq(itemLink.toKey, key), eq(itemLink.kind, options.kind))
				: eq(itemLink.toKey, key),
		)
		.orderBy(asc(itemLink.createdAt), asc(itemLink.fromKey));
}

/**
 * What the public item page shows. Only records that are published (`deleted = 0`)
 * and not hidden by a configured tag are listed. `related` is the union of both
 * directions without duplicates.
 */
export async function getPublicItemLinks(
	db: Executor,
	key: string,
	options: { hiddenTags?: readonly string[] } = {},
): Promise<PublicItemLinks> {
	const links = await getPublicItemLinksForKeys(db, [key], options);
	return links.get(key) ?? { cites: [], citedBy: [], related: [] };
}

/**
 * `getPublicItemLinks` for many records at once (used by the search projection).
 * Applies the same visibility rules as the single-record reader.
 */
export async function getPublicItemLinksForKeys(
	db: Pick<Executor, "select">,
	keys: readonly string[],
	options: { hiddenTags?: readonly string[] } = {},
): Promise<Map<string, PublicItemLinks>> {
	const result = new Map<string, PublicItemLinks>();
	if (keys.length === 0) return result;
	// Each direction follows its own index. When both ends are wanted the
	// link contributes to both records, with visibility checked on the other end.
	const edges = (outgoing: boolean) => db.select({
		fromKey: itemLink.fromKey,
		kind: itemLink.kind,
		toKey: itemLink.toKey,
		createdAt: itemLink.createdAt,
		other: sql<string>`${outgoing ? itemLink.toKey : itemLink.fromKey}`.as("other"),
	}).from(itemLink).where(matchesItemKeys(outgoing ? itemLink.fromKey : itemLink.toKey, keys));
	const links = unionAll(edges(true), edges(false)).as("links");
	const hiddenTags = options.hiddenTags ?? [];
	const query = db.select({
		fromKey: links.fromKey,
		kind: links.kind,
		toKey: links.toKey,
		visibleKey: item.key,
	}).from(links)
		.innerJoin(item, eq(item.key, links.other))
		.where(and(eq(item.deleted, 0), noHiddenTag(db, hiddenTags, item.key)))
		.orderBy(asc(links.createdAt), asc(links.fromKey), asc(links.toKey));
	const rows = await prepareSingleRecord(keys, `record_links_${hiddenTags.length}`, query);
	const sets = new Map<
		string,
		{ cites: Set<string>; citedBy: Set<string>; related: Set<string> }
	>();
	const bucket = (key: string) => {
		let entry = sets.get(key);
		if (!entry) {
			entry = {
				cites: new Set(),
				citedBy: new Set(),
				related: new Set(),
			};
			sets.set(key, entry);
		}
		return entry;
	};
	const wanted = new Set(keys);
	for (const row of rows) {
		const outgoing = row.visibleKey === row.toKey;
		const key = outgoing ? row.fromKey : row.toKey;
		if (!wanted.has(key)) continue;
		const direction = outgoing ? "cites" : "citedBy";
		bucket(key)[row.kind === "related" ? "related" : direction].add(row.visibleKey);
	}
	for (const [key, entry] of sets) {
		result.set(key, {
			cites: [...entry.cites],
			citedBy: [...entry.citedBy],
			related: [...entry.related],
		});
	}
	return result;
}

/**
 * Mirrors one kind of source-owned link for the given records.
 * Rows owned by the editor or another source are never touched. Returns every
 * record whose public link projection changed so the caller can reindex it.
 */
export async function replaceSourceLinks(
	tx: Executor,
	input: {
		sourceConnectionKey: string;
		kind: ItemLinkKind;
		fromKeys: string[] | "all";
		links: SourcePair[];
	},
): Promise<{ changedItemKeys: string[]; inserted: number; removed: number }> {
	const { added, removed } = await replaceSourcePairs(
		tx,
		{ origin: sourceItemLinkOrigin(input.sourceConnectionKey), kind: input.kind },
		input.fromKeys,
		input.links.filter((link) => link.fromKey !== link.toKey),
	);
	const changed = new Set([...removed, ...added].flatMap((pair) => [pair.fromKey, pair.toKey]));
	return { changedItemKeys: [...changed].sort(), inserted: added.length, removed: removed.length };
}

/**
 * Replaces the editor's links of one kind for a record. Only `manual` rows change.
 * `cites` is directed, so only rows starting at `fromKey` are looked at.
 * `related` is one link seen from both sides: rows in either direction count as
 * present, removal deletes the row whichever side stored it, and new links are
 * stored as `fromKey → toKey`. Returns the other-end keys added and removed.
 */
export async function replaceManualLinks(
	tx: Executor,
	input: { fromKey: string; kind: ItemLinkKind; toKeys: string[] },
): Promise<{ added: string[]; removed: string[] }> {
	const wanted = [...new Set(input.toKeys)].filter(
		(key) => key !== input.fromKey,
	);
	const symmetric = input.kind === "related";
	const ownRows = and(
		eq(itemLink.kind, input.kind),
		eq(itemLink.origin, MANUAL_ITEM_LINK_ORIGIN),
		symmetric
			? or(
					eq(itemLink.fromKey, input.fromKey),
					eq(itemLink.toKey, input.fromKey),
				)
			: eq(itemLink.fromKey, input.fromKey),
	);
	const current = await tx
		.select({ fromKey: itemLink.fromKey, toKey: itemLink.toKey })
		.from(itemLink)
		.where(ownRows);
	const otherEnd = (row: { fromKey: string; toKey: string }) =>
		row.fromKey === input.fromKey ? row.toKey : row.fromKey;
	const currentKeys = new Set(current.map(otherEnd));
	const added = wanted.filter((key) => !currentKeys.has(key));
	const removed = [...currentKeys].filter((key) => !wanted.includes(key));
	if (removed.length > 0) {
		await tx
			.delete(itemLink)
			.where(
				and(
					ownRows,
					symmetric
						? or(
								inArray(itemLink.toKey, removed),
								inArray(itemLink.fromKey, removed),
							)
						: inArray(itemLink.toKey, removed),
				),
			);
	}
	if (added.length > 0) {
		await tx.insert(itemLink).values(
			added.map((toKey) => ({
				fromKey: input.fromKey,
				toKey,
				kind: input.kind,
				origin: MANUAL_ITEM_LINK_ORIGIN,
			})),
		);
	}
	return { added, removed };
}

/**
 * `manual` link keys per kind, as stored in the record draft payload:
 * outgoing `cites`, and `related` in both directions (one link, two sides).
 */
export async function getManualLinkKeys(
	db: Executor,
	fromKey: string,
): Promise<{ cites: string[]; related: string[] }> {
	const rows = await db
		.select({
			fromKey: itemLink.fromKey,
			toKey: itemLink.toKey,
			kind: itemLink.kind,
		})
		.from(itemLink)
		.where(
			and(
				eq(itemLink.origin, MANUAL_ITEM_LINK_ORIGIN),
				or(
					eq(itemLink.fromKey, fromKey),
					and(
						eq(itemLink.toKey, fromKey),
						eq(itemLink.kind, "related"),
					),
				),
			),
		)
		.orderBy(
			asc(itemLink.createdAt),
			asc(itemLink.toKey),
			asc(itemLink.fromKey),
		);
	const related = new Set<string>();
	for (const row of rows) {
		if (row.kind !== "related") continue;
		related.add(row.fromKey === fromKey ? row.toKey : row.fromKey);
	}
	return {
		cites: rows
			.filter((row) => row.kind === "cites")
			.map((row) => row.toKey),
		related: [...related],
	};
}

/** Keys from `keys` that exist in the item table (published or unpublished). */
export async function existingItemKeys(
	db: Executor,
	keys: string[],
): Promise<Set<string>> {
	if (keys.length === 0) return new Set();
	const rows = await db
		.select({ key: item.key })
		.from(item)
		.where(inArray(item.key, keys));
	return new Set(rows.map((row) => row.key));
}

/**
 * Deletes source-owned `related` rows between `itemKey` and `targetKeys` in both
 * directions for the given sources. Used when the editor removes a manual related
 * link: the record is about to tell those sources to drop the pair, and Zotero
 * clears its mirror without bumping the other item's version, so the mirrored rows
 * would otherwise linger. The next sync restores them if a source still has the pair.
 */
export async function removeMirroredSourceRelatedLinks(
	tx: Executor,
	input: {
		itemKey: string;
		sourceConnectionKeys: string[];
		targetKeys: string[];
	},
): Promise<number> {
	if (
		input.targetKeys.length === 0 ||
		input.sourceConnectionKeys.length === 0
	) {
		return 0;
	}
	const origins = input.sourceConnectionKeys.map(sourceItemLinkOrigin);
	const removed = await tx
		.delete(itemLink)
		.where(
			and(
				eq(itemLink.kind, "related"),
				inArray(itemLink.origin, origins),
				or(
					and(
						eq(itemLink.toKey, input.itemKey),
						inArray(itemLink.fromKey, input.targetKeys),
					),
					and(
						eq(itemLink.fromKey, input.itemKey),
						inArray(itemLink.toKey, input.targetKeys),
					),
				),
			),
		)
		.returning({ fromKey: itemLink.fromKey });
	return removed.length;
}
