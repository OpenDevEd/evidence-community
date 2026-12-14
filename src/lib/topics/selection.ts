export type TopicSelectionNode = {
	id: string;
	parent: string | null;
};

/** A selection only needs to look up its own nodes and their parents. */
export type SelectionIndex = Pick<ReadonlyMap<string, TopicSelectionNode>, "get">;

export function selectionIndex(nodes: readonly TopicSelectionNode[], preferred?: SelectionIndex): SelectionIndex {
	if (preferred && !nodes.length) return preferred;
	const byId = new Map(nodes.map((node) => [node.id, node]));
	return preferred ? { get: id => preferred.get(id) ?? byId.get(id) } : byId;
}

/** The IDs from the root down to `id`, as far as `nodes` knows them. */
export function topicAncestry(
	id: string,
	nodes: SelectionIndex,
) {
	const visited = new Set<string>();
	let current = nodes.get(id);
	while (current && !visited.has(current.id)) {
		visited.add(current.id);
		current = current.parent ? nodes.get(current.parent) : undefined;
	}
	return [...visited].reverse();
}

/** Match the deepest tick on each branch. If none are known, keep the original
 * filters so an unknown address still matches nothing instead of everything. */
export function selectionFrontier(
	selected: readonly string[],
	nodes: SelectionIndex,
) {
	if (!selected.length) return [];
	const known: string[] = [];
	const ancestors = new Set<string>();
	for (const id of new Set(selected)) {
		const path = topicAncestry(id, nodes);
		if (!path.length) continue;
		known.push(id);
		for (const parent of path.slice(0, -1)) ancestors.add(parent);
	}
	const deepest = known.filter((id) => !ancestors.has(id));
	return deepest.length ? deepest : [...selected];
}

/** Expands a new selection to its path, or removes a selected branch. */
export function toggleTopicSelection(
	selected: readonly string[],
	id: string,
	nodes: readonly TopicSelectionNode[],
) {
	const byId = selectionIndex(nodes);
	if (!byId.get(id)) return [...selected];

	if (selected.includes(id)) {
		return selected.filter(
			(entry) => entry !== id && !topicAncestry(entry, byId).includes(id),
		);
	}

	return [...new Set([...selected, ...topicAncestry(id, byId)])];
}

/**
 * A domain stays chosen only while something under it is: the topic tree shows a domain as its section's heading, not
 * as a box, so a domain left behind on its own would filter the results with no way to see or clear it. Topics the tree
 * doesn't know are kept.
 */
export function withoutBareRoots(
	selected: readonly string[],
	nodes: readonly TopicSelectionNode[],
) {
	const parents = new Map(nodes.map((node) => [node.id, node.parent]));
	const rootOf = (id: string): string => {
		const parent = parents.get(id);
		return parent ? rootOf(parent) : id;
	};
	const isRoot = (id: string) => parents.get(id) === null;
	const kept = new Set(selected.filter((id) => !isRoot(id)).map(rootOf));
	return selected.filter((id) => !isRoot(id) || kept.has(id));
}
