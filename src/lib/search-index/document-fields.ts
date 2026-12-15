import type { ListItem } from "@/app/api/item/types";
import type { item } from "@/db/schema/tables/item";
import { LIBRARY_OWNED_PAYLOAD_FIELDS } from "@/lib/admin/item-fields";

type ItemRow = typeof item.$inferSelect;

const NON_METADATA_SEARCH_FIELDS = new Set([
	"PDFCoverPageImage",
	"citation",
	"createdAt",
	"deleted",
	"deletedAt",
	"key",
	"revision",
	"sourceConnectionKey",
	"sourceRecordKey",
	"updatedAt",
]);

const present = (value: unknown) => value != null && value !== "";

function addSearchTerm(search: Set<string>, value: unknown) {
	if (typeof value === "string") {
		const text = value.trim();
		if (text) search.add(text);
	} else if (typeof value === "number" || typeof value === "boolean") {
		search.add(String(value));
	}
}

// Gather the searchable values from the same JSON we give readers, including dates converted to strings.
function jsonValue(value: unknown, search?: Set<string>): unknown {
	if (value instanceof Date) value = value.toISOString();
	if (Array.isArray(value)) return value.map((child) => jsonValue(child, search));
	if (value && typeof value === "object") {
		const fields: [string, unknown][] = [];
		for (const [key, child] of Object.entries(value)) {
			if (present(child)) fields.push([key, jsonValue(child, search)]);
		}
		return Object.fromEntries(fields);
	}
	if (search) addSearchTerm(search, value);
	return value;
}

/** Keep extracted PDF text in its own field. Only the parent record contributes metadata to search. */
function cleanRow(row: ItemRow, search?: Set<string>) {
	const fields: Record<string, unknown> = {};
	for (const key of Object.keys(row) as (keyof ItemRow)[]) {
		const value = row[key];
		if (!present(value)) continue;
		if (key === "fullTextPDF" || LIBRARY_OWNED_PAYLOAD_FIELDS.has(key)) continue;
		fields[key] = jsonValue(value, search && !NON_METADATA_SEARCH_FIELDS.has(key) ? search : undefined);
	}
	return fields;
}

export function attachmentFields(row: ItemRow) {
	return cleanRow(row);
}

export function recordFields(row: ItemRow) {
	const values = new Set<string>();
	const fields = cleanRow(row, values);
	return { fields, metadataSearch: [...values].sort() };
}

/** The search index needs the terms. On pages and list cards they repeat the title, abstract and other fields. */
export function displayFields<T extends ListItem>(item: T) {
	if (!("metadataSearch" in item)) return item;
	const { metadataSearch: _terms, ...fields } = item;
	return fields;
}
