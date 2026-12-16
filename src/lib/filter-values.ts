import "server-only";

import { getLibraryConfig } from "@/config/library-config/server";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { publicRecordFilters, searchRecords } from "./search";
import { staleWhileRevalidate } from "./stale-while-revalidate";

/**
 * The filters a library offers only when some public record has a value for them. A library whose records carry no
 * authors' countries (a Zotero group) or no topics would otherwise show a filter with nothing in it.
 */
export type FilterValues = { authorCountries: boolean; topics: boolean };

/** While the search can't answer, every filter stays, as it did before this was asked. */
const EVERY_FILTER: FilterValues = { authorCountries: true, topics: true };

const hasAny = (counts: Record<string, number> | undefined) => Object.values(counts ?? {}).some((count) => count > 0);

async function readFilterValues(config: LibraryServerConfig): Promise<FilterValues> {
	const { facets } = await searchRecords(config, {
		text: "",
		fields: [],
		filters: publicRecordFilters(config.content.tags.hidden),
		size: 0,
		exactTotal: false,
		facets: ["authorCountry", "topicAncestors"],
	});
	return { authorCountries: hasAny(facets.authorCountry), topics: hasAny(facets.topicAncestors) };
}

/**
 * Which of those filters the whole library has values for, read for every page's layout so the sidebar knows before
 * its first frame. Not the current results: a filter that empties under a search would vanish while it is used.
 * The last answer is served at once and asked again after a minute, so an import's first topics show soon after.
 */
export async function getFilterValues(): Promise<FilterValues> {
	const config = await getLibraryConfig();
	return staleWhileRevalidate(`filter-values:${config.revision}`, 60_000, (previous: FilterValues | undefined) =>
		readFilterValues(config).catch((error: unknown) => {
			console.error("Reading which filters have values failed; they stay as they were", error);
			return previous ?? EVERY_FILTER;
		}),
	);
}
