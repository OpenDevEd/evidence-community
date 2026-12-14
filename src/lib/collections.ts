import type { Collection } from "@/app/api/collections/types";
import type { LibraryPublicConfig } from "@/config/library-config/schema";

export class RuntimeCollectionConfigurationError extends Error {
	readonly missingIds: readonly string[];

	constructor(missingIds: readonly string[]) {
		const sortedIds = [...missingIds].sort();
		super(
			`Configured collection IDs do not exist: ${sortedIds.join(", ")}`,
		);
		this.name = "RuntimeCollectionConfigurationError";
		this.missingIds = sortedIds;
	}
}

/** Keep siblings in input order, even if they arrived before their parent. */
export function childrenByParent<T>(rows: readonly T[], parentOf: (row: T) => string | null) {
	const groups = new Map<string | null, T[]>();
	for (const row of rows) {
		const parent = parentOf(row);
		const siblings = groups.get(parent);
		if (siblings) siblings.push(row);
		else groups.set(parent, [row]);
	}
	return groups;
}

type Placed = Collection & { level: number; ancestry: string[]; title: string };

/** The root supplies the title. Ancestry is the chain between it and this node. */
function placed(row: Collection, parent?: Placed): Placed {
	if (!parent) return { ...row, level: 0, ancestry: [], title: row.title || row.key, originalFacet: undefined };
	return {
		...row,
		level: parent.level + 1,
		ancestry: parent.level ? [...parent.ancestry, parent.key] : [],
		title: parent.title,
		originalFacet: parent.originalFacet ?? parent.key,
	};
}

export function buildHierarchy(collections: readonly Collection[]): Collection[] {
	const children = childrenByParent(collections, row => row.parentCollection);
	function branch(row: Collection, parent?: Placed): Collection {
		const node = placed(row, parent);
		node.children = (children.get(row.key) ?? []).map(child => branch(child, node));
		return node;
	}
	return (children.get(null) ?? []).map(root => branch(root));
}

/** Include the roots themselves. Keep the traversal order used for editor locks
 * and stop at a repeated key, including a damaged branch that leads back to itself. */
export function collectionBranchKeys(
	rows: readonly Pick<Collection, "key" | "parentCollection">[],
	roots: readonly string[],
) {
	const children = childrenByParent(rows, row => row.parentCollection);
	const pending = [...roots];
	const branch = new Set<string>();
	while (pending.length) {
		const key = pending.pop()!;
		if (branch.has(key)) continue;
		branch.add(key);
		for (const child of children.get(key) ?? []) pending.push(child.key);
	}
	return branch;
}

/** A chosen row and every branch leading to it show their children. */
export function collectionSelection(hierarchy: readonly Collection[], keys: readonly string[]) {
	const selected = new Set(keys);
	const open = new Set<string>();
	function mark(row: Collection) {
		let show = selected.has(row.key);
		for (const child of row.children ?? []) {
			if (mark(child)) show = true;
		}
		if (show) open.add(row.key);
		return show;
	}
	if (selected.size) hierarchy.forEach(mark);
	return { selected, open };
}

/** Only sections with a matching item in this library can be opened.
 * Topics and sources put their section ID on the root as well as its children. */
export function collectionSections(
	collections: readonly Collection[] | undefined,
	hierarchy: readonly Collection[],
	counts: Record<string, number> | undefined,
) {
	const sections = new Set<string>();
	const collectionsAncestry: Record<string, number> = {};
	if (collections && counts) {
		for (const { key, originalFacet } of collections) {
			if (!Object.hasOwn(counts, key)) continue;
			collectionsAncestry[key] = counts[key];
			if (originalFacet && counts[key]) sections.add(originalFacet);
		}
	}
	return {
		displayedCollections: hierarchy.filter(section => sections.has(section.key)),
		counts: collectionsAncestry,
	};
}

type CollectionConfig = LibraryPublicConfig["collections"][number];

/** Even disabled sections need a catalog read. A missing ID is a configuration error. */
export function hasCollectionSections(config: Pick<LibraryPublicConfig, "collections">) {
	return config.collections.length > 0;
}

function orderedRoots(config: readonly CollectionConfig[]) {
	return config.map((root, index) => ({ root, index }))
		.filter(({ root }) => root.enabled)
		.sort((a, b) => (a.root.order ?? a.index) - (b.root.order ?? b.index) || a.root.id.localeCompare(b.root.id));
}

/** Selecting a folder as a section starts a new path and title there. If two
 * sections overlap, the first one in display order owns their shared rows. */
export function applyRuntimeCollectionConfiguration(
	collections: readonly Collection[],
	configured: readonly CollectionConfig[],
): Collection[] {
	const ids = new Set(collections.map(row => row.key));
	const missing = configured.filter(row => !ids.has(row.id)).map(row => row.id);
	if (missing.length) throw new RuntimeCollectionConfigurationError(missing);

	const byKey = new Map<string, Collection>();
	const excluded = new Set(configured.filter(row => !row.enabled).map(row => row.id));
	function index(node: Collection) {
		byKey.set(node.key, node);
		for (const child of node.children ?? []) {
			if (excluded.has(node.key)) excluded.add(child.key);
			index(child);
		}
	}
	buildHierarchy(collections).forEach(index);

	const result: Collection[] = [];
	function append(row: Collection, parent?: Placed) {
		if (excluded.has(row.key)) return;
		excluded.add(row.key);
		const node = placed(row, parent);
		result.push({ ...node, children: undefined, level: undefined });
		for (const child of row.children ?? []) append(child, node);
	}

	for (const { root } of orderedRoots(configured)) {
		const row = byKey.get(root.id);
		if (!row) throw new RuntimeCollectionConfigurationError([root.id]);
		append({ ...row, title: root.title ?? row.name ?? row.title ?? row.key, parentCollection: null });
	}
	return result;
}
