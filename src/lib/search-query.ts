import type { inferParserType } from "nuqs";
import type { LibraryPublicConfig } from "@/config/library-config/schema";
import {
	getRuntimeSearchScopeOptions,
	normalizeRuntimeYearRange,
	resolveRuntimeSearchScope,
	scopeWithoutWords,
	type RuntimeSearch,
} from "@/config/library-config/search";
import { ITEMS_PER_PAGE, SORT_OPTIONS } from "@/constants/items";
import { COUNTRIES } from "@/constants/misc";
import { findEntryByPath } from "./country";
import { libraryResultLimit } from "./search-filter-constants";
import { loadSearchParams, resultParams, type searchParamsLoader } from "./searchParams";
import { facetTags } from "./tag-filters";

export type QueryIssue = { parameter: string; message: string };
/** The server's configuration names the library's search connections; the public one carries the limit they give. */
type ResultLimitConfig = { services?: { search: { elasticsearch?: unknown; indexOnly?: boolean } }; resultLimit?: number };
export type SearchQueryConfig = ResultLimitConfig & {
	filters: LibraryPublicConfig["filters"];
	search: RuntimeSearch;
	topics?: { enabled: boolean };
	/** The server's configuration lists its sources; the public one has already turned the filter off below two. */
	sources?: readonly unknown[];
};
type SearchParams = Partial<inferParserType<typeof searchParamsLoader>>;
/** What the library runs for one param, and what was wrong with what it was given. */
type Resolved<T> = { value: T; issue?: string };

/** Index-only loads replace the entire catalogue and keep no first-publication history. */
export function offeredSorts(config: Pick<SearchQueryConfig, "services" | "search">) {
	return config.services?.search.indexOnly || config.search.indexOnly
		? SORT_OPTIONS.filter(option => !option.needsHistory)
		: SORT_OPTIONS;
}

function resolveSort(sort: string | undefined, config: SearchQueryConfig): Resolved<string> {
	const sorts = offeredSorts(config).map((option) => option.key);
	if (!sort || sorts.includes(sort)) return { value: sort || SORT_OPTIONS[0].key };
	return {
		value: SORT_OPTIONS[0].key,
		issue: `sort must be one of: ${sorts.join(", ")}.`,
	};
}

function resolveScope(scope: string | undefined, search: RuntimeSearch) {
	const value = resolveRuntimeSearchScope(scope, search);
	if (!scope || scope === value) return { value };
	const scopes = getRuntimeSearchScopeOptions(search).map((option) => option.key);
	return { value, issue: `scope must be one of: ${scopes.join(", ")}.` };
}

function resolveRange(
	range: string | undefined,
	filters: SearchQueryConfig["filters"],
): Resolved<string> {
	const value = normalizeRuntimeYearRange(range, filters);
	if (!range || value) return { value };
	return {
		value,
		issue: filters.years.enabled
			? "range must be a year, or two years in order, such as 2020 or 2020-2024."
			: "This community has no year filter.",
	};
}

/** A filter the library may have switched off: its values, or none and why. */
function resolveOffered(
	values: string[] | undefined,
	offered: boolean,
	filter: string,
): Resolved<string[]> {
	if (offered) return { value: values ?? [] };
	return {
		value: [],
		...(values?.length ? { issue: `This community has no ${filter} filter.` } : {}),
	};
}

/** Readers filter by sources when the library turns it on and has two or more: one source would filter nothing. */
export const offersSources = (config: Pick<SearchQueryConfig, "filters" | "sources">) =>
	config.filters.sources.enabled && (config.sources === undefined || config.sources.length > 1);

/** A country code, or a continent or region as the country filter lists it. */
const isKnownPlace = (place: string) =>
	Object.hasOwn(COUNTRIES, place) || findEntryByPath(place) !== null;

/** The results this library's page numbers reach. */
export const resultLimitOf = (config: ResultLimitConfig) => config.resultLimit ?? libraryResultLimit(config.services);

/** Use the same filters as a visit to the listing without a query string. */
export function defaultListingParams(config: SearchQueryConfig) {
	return resolveSearchQuery(loadSearchParams({}), config).params;
}

const emptySearch = loadSearchParams({});

/** Give the map, the public API and server reads the same cache key for the same filters. */
export function facetParams(params: SearchParams, { search, filters }: SearchQueryConfig) {
	return resultParams({
		...emptySearch,
		...params,
		scope: params.search ? resolveRuntimeSearchScope(params.scope, search) : scopeWithoutWords(params.scope, search),
		tags: facetTags(params.tags, filters.tagFilters),
	});
}

/** The last page a page number reaches on its own, which depends on how many a page holds. */
export const lastNumberedPage = (perPage: number, resultLimit: number) =>
	Math.max(1, Math.floor(resultLimit / perPage));

/**
 * The page a search opens on. A page past the numbered ones needs the cursor that places it; a cursor on a numbered
 * page places nothing and is dropped. A page that cannot be reached opens on the first.
 */
function resolvePage(params: SearchParams, perPage: number, resultLimit: number) {
	const page = Number(params.page);
	const cursor = params.after || params.before;
	if (!Number.isInteger(page) || page < 1) return { page: 1, after: "", before: "" };
	if (page <= lastNumberedPage(perPage, resultLimit)) return { page, after: "", before: "" };
	return cursor ? { page, after: params.after ?? "", before: params.before ?? "" } : { page: 1, after: "", before: "" };
}

function resolveCountry(
	places: string[] | undefined,
	offered: boolean,
	name = "country",
): Resolved<string[]> {
	const filter = resolveOffered(places, offered, name);
	const unknown = filter.value.filter((place) => !isKnownPlace(place));
	if (unknown.length === 0) return filter;
	return {
		value: filter.value.filter(isKnownPlace),
		issue: `${name} takes two-letter codes such as QA, or a region as the community lists it. Unknown: ${unknown.join(", ")}.`,
	};
}

/**
 * The search this library runs for these params. Whatever it does not offer
 * is put right and named in `issues`. A page ignores them, so an old or
 * mistyped link still opens; the API refuses the request with them.
 */
export function resolveSearchQuery<P extends SearchParams>(
	params: P,
	config: SearchQueryConfig,
	perPage: number = ITEMS_PER_PAGE,
) {
	const resolved = {
		sort: resolveSort(params.sort, config),
		scope: resolveScope(params.scope, config.search),
		range: resolveRange(params.range, config.filters),
		institution: resolveOffered(
			params.institution,
			config.filters.institution.mode !== "hidden",
			"institution",
		),
		country: resolveCountry(params.country, config.search.country),
		// The authors' countries are offered wherever the country focus is.
		author_country: resolveCountry(params.author_country, config.search.country, "author_country"),
		topics: resolveOffered(
			params.topics,
			Boolean(config.topics?.enabled),
			"topic",
		),
		sources: resolveOffered(params.sources, offersSources(config), "source"),
		study: resolveOffered(params.study, config.filters.studyTypes.enabled, "study type"),
	};
	return {
		params: {
			...params,
			sort: resolved.sort.value,
			scope: resolved.scope.value,
			range: resolved.range.value,
			institution: resolved.institution.value,
			country: resolved.country.value,
			author_country: resolved.author_country.value,
			topics: resolved.topics.value,
			sources: resolved.sources.value,
			study: resolved.study.value,
			...resolvePage(params, perPage, resultLimitOf(config)),
		},
		issues: Object.entries(resolved).flatMap(
			([parameter, { issue }]): QueryIssue[] =>
				issue ? [{ parameter, message: issue }] : [],
		),
	};
}
