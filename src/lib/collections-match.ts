import type { LibraryPublicConfig } from "@/config/library-config/schema";
import type { SelectionIndex } from "./topics/selection";

export type CollectionsMatch = "any" | "all";

/** Whether ticked collections match any or all: the reader's choice where the library lets them switch, else the library's. */
export function collectionsMatch(match: string | undefined, filters: Pick<LibraryPublicConfig["filters"], "collectionsMatch">): CollectionsMatch {
	const { default: fallback, readerSwitch } = filters.collectionsMatch;
	return readerSwitch && (match === "any" || match === "all") ? match : fallback;
}

/** Read folder paths like topic paths, directly from the public catalog's index. */
export function collectionNodes(collections: ReadonlyMap<string, { parentCollection: string | null }>): SelectionIndex {
	return {
		get(id) {
			const row = collections.get(id);
			return row && { id, parent: row.parentCollection };
		},
	};
}
