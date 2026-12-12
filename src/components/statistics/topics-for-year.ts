import type { TopicStats, TopicYearStats } from "./types";

/** Each yearly row already has the exact h-index. An average can't tell
 * us how many of the papers were cited. Only the hierarchy is all-time. */
export function topicsForYear(topicStats: TopicStats[], topicsByYear: TopicYearStats[] | undefined, selectedYear: string): TopicStats[] {
	if (!topicsByYear || selectedYear === "all") return topicStats;
	const byId = new Map(topicStats.map((topic) => [topic.id, topic]));
	return topicsByYear
		.filter((row) => row.year === selectedYear)
		.map((row) => {
			const topic = byId.get(row.id);
			return { ...row, isLeaf: topic?.isLeaf ?? true, children: topic?.children ?? [] };
		})
		.sort((a, b) => b.itemCount - a.itemCount);
}
