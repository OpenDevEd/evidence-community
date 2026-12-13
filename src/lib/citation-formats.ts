import type { Item, ListItem } from "@/app/api/item/types";

export const CITATION_FORMATS = [
	{ id: "apa", label: "APA 7", style: "apa" },
	{ id: "harvard", label: "Harvard (Cite Them Right)", style: "harvard-cite-them-right" },
	{ id: "chicago", label: "Chicago 18 (author–date)", style: "chicago-author-date" },
	{ id: "mla", label: "MLA 9", style: "modern-language-association" },
	{ id: "vancouver", label: "Vancouver (NLM)", style: "nlm-citation-sequence" },
	{ id: "bibtex", label: "BibTeX", style: null },
] as const;

export type CitationStyle =
	| ((typeof CITATION_FORMATS)[number] & { asset?: undefined })
	| { id: string; label: string; asset: string };

export function commonCitationStyle(id: string) {
	return CITATION_FORMATS.find((style) => style.id === id);
}

export type CitationFormat = (typeof CITATION_FORMATS)[number]["id"];
export type FormattedCitation = { text: string; html: string | null };
export type Citations = Record<CitationFormat, FormattedCitation>;
export type CitationResponse = { citations: Citations | null; record: CitationData | null };

export type CitationName = { literal: string } | { family: string; given?: string };
export type CitationDate = { "date-parts": number[][] } | { literal: string };
export type CitationData = {
	id: string;
	type: string;
	title: string;
	"citation-key": string;
	[field: string]: string | number | CitationName[] | CitationDate | undefined;
};

export type CitationItem = Pick<Item | ListItem, "key" | "title" | "itemType"> & Partial<Item | ListItem>;

export function canCiteItem(item: CitationItem | undefined): item is CitationItem {
	return Boolean(item?.key && item.title?.trim() && !["Attachment", "Note"].includes(item.itemType));
}
