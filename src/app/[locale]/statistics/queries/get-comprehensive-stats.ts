import { type ComprehensiveStats, getStatisticsSnapshot } from "./index";
import { getOpenAlexTopicStats } from "./openalex-topic-stats";
import { peekComputedCache, withComputedCache } from "@/lib/cache-utils";
import { getLibraryConfig } from "@/config/library-config/server";
import { getDatabaseForConfig } from "@/db";
import { resolveCitationMeasure } from "./citation-measure";
import { getCachedCollections } from "@/app/api/cache";
import type { Collection } from "@/app/api/collections/types";
import type { ShownCollections } from "./topic-stats";
import { statisticsCacheKey } from "./statistics-cache-key";

/** Figures older than this are recounted behind the ones shown, so a library that grows every night catches up. */
const STATISTICS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export async function getComprehensiveStats(
	requestedCitationMeasure?: string,
): Promise<ComprehensiveStats> {
	const { config, key, compute, citationMeasure } = await statisticsRequest(requestedCitationMeasure);
	return { ...(await withComputedCache(config, key, compute, { maxAgeMs: STATISTICS_MAX_AGE_MS })), citationMeasure };
}

/**
 * The cached statistics, or null while they are counted in the background: for a page that shows without them.
 */
export async function peekComprehensiveStats(): Promise<ComprehensiveStats | null> {
	const { config, key, compute, citationMeasure } = await statisticsRequest();
	const stats = await peekComputedCache(config, key, compute, { maxAgeMs: STATISTICS_MAX_AGE_MS });
	return stats && { ...stats, citationMeasure };
}

async function statisticsRequest(requestedCitationMeasure?: string) {
	const config = await getLibraryConfig();
	const db = await getDatabaseForConfig(config);
	// Statistics count what a reader could find in the library, nothing hidden from it.
	const hidden = config.content.tags.hidden;
	const { measure, options } = await resolveCitationMeasure(
		db,
		requestedCitationMeasure,
	);
	// No fallback: statistics computed without the collections would be cached with every topic missing.
	const shown = shownCollections(await getCachedCollections(config));
	return {
		config,
		key: statisticsCacheKey(config, shown, measure.key),
		citationMeasure: { selectedKey: measure.key, options },
		compute: async () => {
			const { collections, topicRecords, ...stats } = await getStatisticsSnapshot(
				db, measure, hidden, shown, config.topics.enabled,
			);
			// Releasing the connection first keeps a catalog request from tying up the pool.
			const openAlex = await getOpenAlexTopicStats(db, config, topicRecords);
			return {
				...stats,
				computedAt: new Date().toISOString(),
				collectionsByYear: collections.topicsByYear,
				topicStats: collections.topicStats,
				topicOverview: collections.topicOverview,
				openAlexTopicsByYear: openAlex.topicsByYear,
				openAlexTopicStats: openAlex.topicStats,
				openAlexTopicOverview: openAlex.topicOverview,
			};
		},
	};
}

/**
 * Every collection the library shows, nested ones included, by key with its public name and parent. A shown root is
 * named by its configured title; the hierarchy copies that title onto every collection below it, so those go by their
 * own names.
 */
function shownCollections(
	collections: readonly Collection[],
): ShownCollections {
	// The cached collections are already flat, every level listed.
	return new Map(
		collections.map((collection) => [
			collection.key,
			{
				title: publicTitle(collection),
				parent: collection.parentCollection || undefined,
			},
		]),
	);
}

function publicTitle(collection: Collection) {
	const title = collection.parentCollection
		? collection.name
		: collection.title || collection.name;
	return title || collection.key;
}
