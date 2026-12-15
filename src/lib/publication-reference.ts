/** Chat and digests use the same title for a record that has none. */
export function publicationReference({ key, title }: { key: string; title?: string | null }) {
	return { key, title: title || "Untitled publication" };
}
