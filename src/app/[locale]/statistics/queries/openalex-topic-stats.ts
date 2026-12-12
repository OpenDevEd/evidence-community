import type { LibraryServerConfig } from "@/config/library-config/schema";
import type { Database } from "@/db";
import { resolveTopicAncestry } from "@/lib/topics/catalog";
import { topicStatistics, topicTitlePath, type TopicRecord } from "./topic-stats";

/** Resolve names after releasing the statistics connection. The catalog may need a network request. */
export async function getOpenAlexTopicStats(db: Database, config: LibraryServerConfig, rows: TopicRecord[]) {
	const ids = new Set<string>();
	for (const row of rows) for (const topic of row.topics) ids.add(topic);
	const nodes = ids.size ? await resolveTopicAncestry([...ids], { database: db, config }) : [];
	const byId = new Map(nodes.map((node) => [node.id, node]));
	return topicStatistics(rows, (id) => {
		const path = [];
		for (let node = byId.get(id); node; node = node.parent ? byId.get(node.parent) : undefined) {
			path.push({
				id: node.id,
				topic: node.name,
				parentId: node.parent ?? undefined,
				parentTopic: node.parent ? byId.get(node.parent)?.name : undefined,
				level: node.path.length,
				fullPath: topicTitlePath(node.path),
				isLeaf: node.childCount === 0,
			});
		}
		return path;
	});
}
