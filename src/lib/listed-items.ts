import { PENDING_CITATION, type ItemGetResponse, type ListItem } from "@/app/api/item/types";

const STORAGE_KEY = "lastFetchedData";
const LIMIT = 100;

// The record page takes one snapshot as it opens. Read it then or when merging
// more results, so a storage write never asks every card to parse the whole list.
function listedItems(): ListItem[] {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const saved = JSON.parse(raw);
		return Array.isArray(saved?.items) ? saved.items : [];
	} catch {
		return [];
	}
}

function latestItems(items: readonly ListItem[]) {
	const latest = new Map<string, ListItem>();
	for (const item of listedItems().concat(items)) {
		if (!item?.key) continue;
		// A repeat moves to the end, keeping the results on screen past the limit.
		latest.delete(item.key);
		latest.set(item.key, item.citation === PENDING_CITATION ? item : { ...item, citation: PENDING_CITATION });
	}
	return Array.from(latest.values()).slice(-LIMIT);
}

export function rememberListedItems(items: readonly ListItem[]) {
	if (!Array.isArray(items) || !items.length) return;
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ items: latestItems(items) }));
	} catch {
		// Private storage or a full quota must leave the full record usable.
	}
}

export function listedItem(key: string): ItemGetResponse | undefined {
	const item = listedItems().find((entry) => entry?.key === key);
	// List attachments carry just the fields the record page needs for its first paint.
	return item ? ({ item: { ...item, citation: item.citation ?? PENDING_CITATION } } as ItemGetResponse) : undefined;
}
