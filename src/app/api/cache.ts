import { cache } from "react";
import { getDatabase, getDatabaseForConfig } from "@/db";
import { getItem } from "./item/[key]/route";
import { and, eq, sql } from "drizzle-orm";
import { outbox } from "@opendeved/evidence-library-core";
import { isIndexOnly } from "@/lib/search-index/index-only";
import { displayFields } from "@/lib/search-index/document-fields";
import { readIndexedStatus } from "@/lib/search-index/index-only-read";
import { readPublicLibraryStatus, type PublicLibraryStatus } from "@/lib/library-export-records";
import { getCollections } from "./collections/data";
import type { Collection, CollectionsGetResponse } from "./collections/types";
import { PENDING_CITATION, type Item } from "./item/types";
import { getPublicSources } from "./sources/data";
import { cacheLife, cacheTag } from "next/cache";
import { getLibraryConfig } from "@/config/library-config/server";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { hasCollectionSections, RuntimeCollectionConfigurationError } from "@/lib/collections";
import { filterJson, parseFilterJson } from "@/lib/public-filter-response";
import { collectionNodes } from "@/lib/collections-match";
import { atPublicVersion, staleWhileRevalidate } from "@/lib/stale-while-revalidate";
import { withTopicNames } from "@/lib/topics/server";

// --- Collections ---

type CachedCollectionsResult =
	| { ok: true; data: ReturnType<typeof filterJson> }
	| { ok: false; missingIds: readonly string[] };

const noCollections = filterJson({ collections: [] });

async function _getCollectionsCached(
	configRevision: string,
	config: LibraryServerConfig,
): Promise<CachedCollectionsResult> {
	"use cache";
	cacheLife({ revalidate: 300 });
	cacheTag("collections");
	try {
		// Keep the public JSON here so a hit in Next's cache doesn't have to
		// reconstruct thousands of rows and their dates for the API.
		return { ok: true, data: filterJson({ collections: await getCollections(config) }) };
	} catch (error) {
		if (error instanceof RuntimeCollectionConfigurationError) {
			return {
				ok: false,
				missingIds: error.missingIds,
			};
		}

		throw error;
	}
}

export async function getCachedCollectionsResult(config?: LibraryServerConfig): Promise<CachedCollectionsResult> {
	const libraryConfig = config ?? (await getLibraryConfig());
	if (!hasCollectionSections(libraryConfig)) return { ok: true, data: noCollections };
	return _getCollectionsCached(libraryConfig.revision, libraryConfig);
}

export async function collectionCatalog(config?: LibraryServerConfig) {
	const result = await getCachedCollectionsResult(config);
	if (!result.ok) {
		throw new RuntimeCollectionConfigurationError(result.missingIds);
	}

	return result.data;
}

function collectionRows(json: Uint8Array) {
	return parseFilterJson<CollectionsGetResponse>(json).collections;
}

// Only the three database timestamps are dates. Leave strings in relation data alone.
function withDates(row: Collection) {
	row.createdAt = new Date(row.createdAt);
	row.updatedAt = new Date(row.updatedAt);
	if (row.deletedAt) row.deletedAt = new Date(row.deletedAt);
	return row;
}

export async function getCachedCollections(config?: LibraryServerConfig) {
	return collectionRows((await collectionCatalog(config)).json).map(withDates);
}

async function collectionIndex(config?: LibraryServerConfig) {
	const { etag, json } = await collectionCatalog(config);
	// Next decides freshness. Its digest covers the entire public catalog.
	return atPublicVersion("collection-index", etag, () =>
		new Map(collectionRows(json).map(row => [row.key, row])),
	);
}

export async function getCollectionFilterNodes() {
	return collectionNodes(await collectionIndex());
}

/** Attach the matching public folders to records in one result, in each record's own order. */
export async function getRecordCollections(config?: LibraryServerConfig) {
	const byKey = await collectionIndex(config);
	// The response can share a folder between records, but never shares mutable
	// dates, relations or ancestry with another response or the stored index.
	const copies = new Map<string, Collection>();
	function folder(key: string) {
		const copy = copies.get(key);
		if (copy) return copy;
		const row = byKey.get(key);
		if (!row) return;
		const local = withDates(JSON.parse(JSON.stringify(row)));
		copies.set(key, local);
		return local;
	}

	return function withCollections<T extends Pick<Item, "collectionsAncestry" | "collectionsData">>(item: T) {
		item.collectionsData = item.collectionsAncestry?.map(folder).filter(row => row !== undefined);
		return item;
	};
}

// --- Sources ---

async function _getSourcesCached(_configRevision: string, config: LibraryServerConfig) {
	"use cache";
	// A Zotero group renamed at Zotero shows within five minutes; a source renamed in the configuration at once.
	cacheLife({ revalidate: 300 });
	cacheTag("sources");
	return getPublicSources(config);
}

export async function getCachedSources(config?: LibraryServerConfig) {
	const libraryConfig = config ?? (await getLibraryConfig());
	return _getSourcesCached(libraryConfig.revision, libraryConfig);
}

// Share the database read within one render, without keeping an older public revision.
export const getCachedItem = cache(getItem);

/**
 * The record's public version. Every public change writes an outbox row for the
 * record (and its parent when a child changes) in the writer's own transaction.
 * Rows are never deleted, and a re-queued row takes a new id (see
 * enqueueItemSearchReprojection), so the sum of ids grows with each committed
 * change, whatever order transactions commit in.
 */
export async function readItemVersion(key: string) {
	const db = await getDatabase();
	const [row] = await db
		.select({ version: sql<string>`coalesce(sum(${outbox.id}), 0)::text` })
		.from(outbox)
		.where(and(eq(outbox.entityType, "item"), eq(outbox.entityKey, key)));
	return row?.version ?? "0";
}

// A new version or config revision is a new key, so a committed change, hide
// included, is read fresh on the next request. Old entries age out of memory.
// "Not found" is kept too. Full text is left out.
async function readCachedPublicItem(key: string, _configRevision: string, _version: string) {
	"use cache";
	cacheLife("max");
	cacheTag(`item:${key}`, "library");
	return getItem(key);
}

export const getCachedItemSmall = cache(async (key: string) => {
	const config = await getLibraryConfig();
	// Nothing tells an index-only library's cache that a load replaced a record, and reading the index is quick.
	if (isIndexOnly(config)) return getCachedItem(key);
	return readCachedPublicItem(key, config.revision, await readItemVersion(key));
});

/** Leave the cached record intact for the API and give the browser just the record fields. */
export function displayRecord<T extends { item: Item | null }>(data: T) {
	return data.item ? { ...data, item: displayFields(data.item) } : data;
}

/** Both record pages reserve the citation while its text is loading. */
export async function getPageItem(key: string) {
	const data = await getCachedItemSmall(key);
	if (!data.item || data.item.citation) return data;
	return { ...data, item: { ...data.item, citation: PENDING_CITATION } };
}

export async function getCachedItemPage(key: string) {
	return withTopicNames(await getPageItem(key));
}

/**
 * The library's public record count and last update, which every page's layout reads. Counting a large library takes
 * about a second, so the last count answers at once and a fresh one is taken behind it after a minute.
 */
export async function getCachedStatus(): Promise<PublicLibraryStatus> {
	const config = await getLibraryConfig();
	return staleWhileRevalidate(`status:${config.revision}`, 60_000, async () =>
		isIndexOnly(config)
			? readIndexedStatus(config)
			: readPublicLibraryStatus(await getDatabaseForConfig(config), config),
	);
}
