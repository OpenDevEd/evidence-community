import { item } from "@/db/schema/tables/item";
import { eq, sql } from "drizzle-orm";
import { itemToCollection } from "@/db/schema/tables/itemToCollection";
import { counted, type CountedLibrary } from "./citation-measure";
import { percentage } from "./percentage";
import { CitationTotals } from "./citation-totals";

export type TopicStats = {
	/** The collection keys from the top down: titles need not be unique, so topics are told apart by these. */
	id: string;
	topic: string;
	level: number;
	parentTopic?: string;
	fullPath: string;
	itemCount: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	hIndex: number;
	isLeaf: boolean;
	children: string[];
};

export type TopicOverview = {
	totalTopics: number;
	maxDepth: number;
	topLevelTopics: number;
	avgItemsPerTopic: number;
	topicDistribution: {
		level: number;
		count: number;
		percentage: number;
	}[];
};

export type TopicYearStats = {
	id: string;
	topic: string;
	fullPath: string;
	level: number;
	parentTopic?: string;
	year: string;
	itemCount: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	hIndex: number;
};

/** The collections a library shows, by key: the public title and the shown collection it sits in. */
export type ShownCollections = ReadonlyMap<string, { title: string; parent?: string }>;

/** Joins titles into a path; a title may itself contain "/", so paths use a separator titles do not. */
export function topicTitlePath(titles: readonly string[]) {
	return titles.join(" › ");
}

/**
 * Topics are the collections a publication is in, named by their public titles along the shown collections above
 * them. A collection the library does not show is not a topic, so internal folders and bare keys never appear.
 */
export function topicPaths(collectionKey: string, shown: ShownCollections) {
	const keys: string[] = [];
	const titles: string[] = [];
	for (let key: string | undefined = collectionKey; key && titles.length < 20; key = shown.get(key)?.parent) {
		const entry = shown.get(key);
		if (!entry) break;
		keys.unshift(key);
		titles.unshift(entry.title);
	}
	return titles.map((topic, index) => ({
		id: keys.slice(0, index + 1).join("/"),
		parentId: index > 0 ? keys.slice(0, index).join("/") : undefined,
		topic,
		fullPath: topicTitlePath(titles.slice(0, index + 1)),
		level: index + 1,
		parentTopic: index > 0 ? titles[index - 1] : undefined,
	}));
}

function topicOverview(topicStats: readonly TopicStats[]): TopicOverview {
	const byLevel: number[] = [];
	let items = 0;
	for (const { level, itemCount } of topicStats) {
		byLevel[level - 1] = (byLevel[level - 1] ?? 0) + 1;
		items += itemCount;
	}
	return {
		totalTopics: topicStats.length,
		maxDepth: byLevel.length,
		topLevelTopics: byLevel[0] ?? 0,
		avgItemsPerTopic: Number((items / (topicStats.length || 1)).toFixed(1)),
		topicDistribution: Array.from(byLevel, (count = 0, index) => ({
			level: index + 1,
			count,
			percentage: percentage(count, topicStats.length, 1),
		})),
	};
}

export type TopicRecord = { topics: string[]; year: number | null; citations: number };
type Topic = ReturnType<typeof topicPaths>[number] & { isLeaf?: boolean };
type Figures = { topic: Topic; children: Topic[]; all: CitationTotals; years: Map<number, CitationTotals> };
type Annual = { topic: Topic; year: number; totals: CitationTotals };

function topicFigures(topic: Topic, totals: CitationTotals) {
	return {
		id: topic.id,
		topic: topic.topic,
		level: topic.level,
		parentTopic: topic.parentTopic,
		fullPath: topic.fullPath,
		itemCount: totals.items,
		totalCitations: totals.total,
		avgCitationsPerItem: Number(totals.average.toFixed(2)),
		hIndex: totals.hIndex,
	};
}

function countPublication(stats: Figures, row: TopicRecord, annual: Annual[]) {
	stats.all.add(row.citations);
	if (row.year === null) return;
	let totals = stats.years.get(row.year);
	if (!totals) {
		totals = new CitationTotals();
		stats.years.set(row.year, totals);
		annual.push({ topic: stats.topic, year: row.year, totals });
	}
	totals.add(row.citations);
}

/** One row per publication. Resolve each path once, counting each shared
 * ancestor only once per paper, even across several of its children. */
function countTopics(rows: readonly TopicRecord[], pathOf: (key: string) => Topic[]) {
	const figures = new Map<string, Figures>();
	const annual: Annual[] = [];
	const paths = new Map<string, Figures[]>();
	function figuresOf(key: string) {
		const known = paths.get(key);
		if (known) return known;
		const path = pathOf(key).map((topic) => {
			let stats = figures.get(topic.id);
			if (!stats) {
				stats = { topic, children: [], all: new CitationTotals(), years: new Map() };
				figures.set(topic.id, stats);
			}
			return stats;
		});
		paths.set(key, path);
		return path;
	}
	const seen = new Set<Figures>();
	for (const row of rows) {
		seen.clear();
		for (const key of row.topics) {
			for (const stats of figuresOf(key)) {
				if (seen.has(stats)) continue;
				seen.add(stats);
				countPublication(stats, row, annual);
			}
		}
	}
	return { figures, annual };
}

export function topicStatistics(rows: readonly TopicRecord[], pathOf: (key: string) => Topic[]) {
	const { figures, annual } = countTopics(rows, pathOf);
	for (const { topic } of figures.values()) {
		if (topic.parentId) figures.get(topic.parentId)?.children.push(topic);
	}
	const topicStats = Array.from(figures.values(), ({ topic, children, all }): TopicStats => ({
		...topicFigures(topic, all),
		isLeaf: topic.isLeaf ?? children.length === 0,
		// OpenAlex returns children in catalog ID order. Collections retain first appearance.
		children: (topic.isLeaf === undefined ? children : children.sort((a, b) => a.id < b.id ? -1 : 1))
			.map((child) => child.topic),
	})).sort((a, b) => b.itemCount - a.itemCount);
	const topicsByYear = annual.map(({ topic, year, totals }) => ({
		...topicFigures(topic, totals), year: String(year),
	}));
	return { topicStats, topicOverview: topicOverview(topicStats), topicsByYear };
}

export async function getTopicStats({ tx }: CountedLibrary, shown: ShownCollections) {
	if (!shown.size) return topicStatistics([], () => []);
	const rows = await tx
		.select({
			topics: sql<string[]>`array_agg(${itemToCollection.collectionKey})`,
			year: sql<number | null>`case when ${counted.year} >= 2000 then ${counted.year} end`,
			citations: counted.citations,
		})
		.from(counted)
		.innerJoin(itemToCollection, eq(itemToCollection.itemKey, counted.key))
		.groupBy(counted.key, counted.year, counted.citations);
	const result = topicStatistics(rows, (key) => topicPaths(key, shown));
	result.topicsByYear.sort((a, b) => Number(b.year) - Number(a.year) || b.itemCount - a.itemCount);
	return result;
}

export async function openAlexTopicRecords({ tx }: CountedLibrary) {
	return tx.select({
		topics: sql<string[]>`${item.topics}`,
		year: counted.year,
		citations: counted.citations,
	}).from(counted).innerJoin(item, eq(item.key, counted.key))
		.where(sql`cardinality(${item.topics}) > 0`);
}
