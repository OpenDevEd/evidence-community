export {
	PLATFORM_SEARCH_SCOPE_OPTIONS as SCOPE_OPTIONS,
} from "@/config/library-config/catalogs";

export const ITEMS_PER_PAGE = 20;
/** The most results one request may ask for. More than this is what paging is for. */
export const MAX_ITEMS_PER_PAGE = 100;

export const EXCLUDED_ITEM_TYPES = ["Note", "Attachment", "Annotation"];

export const SORT_OPTIONS = [
	{ key: "relevance", legacyKey: "relevance", name: "Relevance" },
	{ key: "desc", legacyKey: "date_desc", name: "Newest publications", sort: ["dateSortKey:desc"] },
	{ key: "asc", legacyKey: "date_asc", name: "Oldest publications", sort: ["dateSortKey:asc"] },
	{ key: "dateAddedDesc", name: "Added newest first", sort: ["communityAddedAt:desc"], needsHistory: true },
	{ key: "dateAddedAsc", name: "Added oldest first", sort: ["communityAddedAt:asc"], needsHistory: true },
	// Equal counts, most often none, list the newest first.
	{ key: "mostCited", name: "Most cited", sort: ["citationCount:desc", "dateSortKey:desc"] },
	{ key: "leastCited", name: "Least cited", sort: ["citationCount:asc", "dateSortKey:desc"] },
	{ key: "authorAZ", legacyKey: "author_asc", name: "Author A-Z", sort: ["fullNames:asc"] },
	{ key: "authorZA", legacyKey: "author_desc", name: "Author Z-A", sort: ["fullNames:desc"] },
	{ key: "titleAZ", legacyKey: "title_asc", name: "Title A-Z", sort: ["title:asc"] },
	{ key: "titleZA", legacyKey: "title_desc", name: "Title Z-A", sort: ["title:desc"] },
];
