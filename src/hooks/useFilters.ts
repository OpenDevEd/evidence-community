import { useCallback, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { useSearchParams } from "next/navigation";
import { usePathname } from "@/i18n/routing";
import { useQueryStates } from "nuqs";
import { fetcher, buildFacetsQuery } from "@/lib/utils";
import { NO_FILTERS, searchParamsLoader } from "@/lib/searchParams";
import type { CollectionsGetResponse } from "@/app/api/collections/types";
import { FacetsGetResponse } from "@/app/api/facets/types";
import type { SourcesGetResponse } from "@/app/api/sources/types";
import { mediaQuery, useMedia } from "@/hooks/useMedia";
import { buildHierarchy, collectionBranchKeys, hasCollectionSections } from "@/lib/collections";
import { hasPublicFilters, isAdminPath } from "@/lib/path";
import { showsNavbarSearch } from "@/lib/runtime-routing";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";
import { resolveSearchQuery } from "@/lib/search-query";
import { tagParam, tagSelections } from "@/lib/tag-filters";
import { collectionsMatch, type CollectionsMatch } from "@/lib/collections-match";

const TOUCH = mediaQuery("(any-pointer: coarse)");
const NO_COLLECTIONS: CollectionsGetResponse = { collections: [] };

const SWR_OPTIONS = {
	keepPreviousData: true,
	revalidateOnFocus: false,
	revalidateOnReconnect: false,
	revalidateIfStale: false,
};

/**
 * The shared "filters" slice of the library state: the nuqs query params, the
 * collections tree + hierarchy, the facet distribution,
 * and every selection handler.
 *
 * It is split out of {@link useItemsList} (which layers the page-specific items
 * results on top) so it can be hoisted into one app-level provider
 * (`FiltersProvider`). The navbar's filter chips / Explore modal and the library
 * page then read the SAME instance, which:
 *   - removes the duplicate `/collections` + `/facets` fetches each consumer
 *     used to fire on its own, and
 *   - keeps the data resident across navigation, so opening an item no longer
 *     drops and re-pops the active-filter chips while collections "reload".
 *
 * It owns NO items fetch and takes no `userData` — it is the public, shared
 * filtering surface.
 */
/**
 * A page with something above its list (a reader's card) marks where the list
 * starts with this id. Changing page or collection then returns to the list
 * instead of the top of the page, and only when the list's top has scrolled
 * out of view, so it never moves the page down.
 */
export const LIST_TOP_ID = "list-top";

function returnToListTop() {
	const listTop = document.getElementById(LIST_TOP_ID);
	if (!listTop) return undefined;
	if (listTop.getBoundingClientRect().top < 0) listTop.scrollIntoView({ block: "start" });
	return { scroll: false };
}

export function useFilters() {
	const [params, setParams] = useQueryStates(searchParamsLoader);
	const config = useLibraryConfig();
	const { filters, resultLimit, search } = config;
	// What the address says, put right for this library, so the API is only
	// ever asked for a search it offers.
	const runtimeParams = useMemo(
		() => resolveSearchQuery(params, { filters, resultLimit, search, topics: config.topics }).params,
		[config.topics, filters, params, resultLimit, search],
	);

	// Raw search params, only needed downstream for atom-feed serialization.
	const rawSearchParams = useSearchParams();
	const searchParams = useMemo(
		() =>
			Object.fromEntries(rawSearchParams.entries()) as Record<
				string,
				string
			>,
		[rawSearchParams],
	);

	const pathname = usePathname();
	const admin = isAdminPath(pathname, "");
	// The navbar needs names for selected chips. Load the rest alongside
	// Explore when the reader approaches it. SWR keeps them across visits.
	const [exploring, setExploring] = useState<string>();
	const prepareExplore = useCallback(() => setExploring(pathname), [pathname]);
	const exploreRequested = exploring === pathname;
	// A tap gives us no hover time to get the counts before the panel opens.
	const touch = useMedia(TOUCH);
	const showFilters = !admin && (hasPublicFilters(pathname) || exploreRequested ||
		(touch && showsNavbarSearch(pathname, config.features)));
	const selectedCollections = runtimeParams.collections;

	// A page past the numbered ones comes with the cursor of the page next to it.
	const handlePageChange = useCallback(
		(newPage: number, cursor: { after?: string; before?: string } = {}) => {
			setParams({ page: newPage, after: cursor.after ?? null, before: cursor.before ?? null }, returnToListTop());
		},
		[setParams],
	);

	// A cursor places a record in one order only.
	const handleSortChange = useCallback(
		(sort: Set<string>) => {
			const value = sort.values().next().value;
			if (value) setParams({ sort: value, after: null, before: null });
		},
		[setParams],
	);

	const handleScopeChange = useCallback(
		(scope: Set<string>) => {
			const value = scope.values().next().value;
			if (value) setParams({ scope: value });
		},
		[setParams],
	);

	const handleSearchChange = useCallback(
		(text: string) => setParams({ search: text, page: 1 }),
		[setParams],
	);

	// What the results' search box holds and hasn't searched for yet (its wait, SearchBar), read when an action such
	// as Open in OpenScholar has to act on what the reader typed.
	const typedSearch = useRef<string | null>(null);
	const noteTypedSearch = useCallback((text: string | null) => {
		typedSearch.current = text;
	}, []);
	const readTypedSearch = useCallback(() => typedSearch.current, []);

	const handleRangeChange = useCallback(
		(start: string | null, end: string | null) => {
			setParams({ range: [start, end].join(end !== null ? "-" : "") });
		},
		[setParams],
	);

	const handleCollectionSelect = useCallback(
		(collectionId: string) => {
			setParams(
				{ collectionId: collectionId === params.collectionId ? "" : collectionId },
				returnToListTop(),
			);
		},
		[params.collectionId, setParams],
	);

	const handleAuthorSelect = useCallback(
		(author: string) => {
			setParams({ author: author === params.author ? "" : author, page: 1 });
		},
		[params.author, setParams],
	);

	const handleInstitutionSelect = useCallback(
		(institution: string | string[]) => {
			if (Array.isArray(institution)) {
				setParams({
					institution: Array.from(
						new Set([...params.institution, ...institution]),
					),
				});
			} else if (params.institution.includes(institution)) {
				setParams({
					institution: params.institution.filter(
						(i) => i !== institution,
					),
				});
			} else {
				setParams({
					institution: [...params.institution, institution],
				});
			}
		},
		[params.institution, setParams],
	);

	const handleCountrySelect = useCallback(
		(country: string | string[]) => setParams({ country: toggledPlaces(params.country, country) }),
		[params.country, setParams],
	);

	const handleAuthorCountrySelect = useCallback(
		(country: string | string[]) => setParams({ author_country: toggledPlaces(params.author_country, country) }),
		[params.author_country, setParams],
	);

	const handleTopicsChange = useCallback(
		(topics: string[]) => setParams({ topics, page: 1 }),
		[setParams],
	);

	const handleSourceSelect = useCallback(
		(source: string) =>
			setParams({
				sources: params.sources.includes(source)
					? params.sources.filter((value) => value !== source)
					: [...params.sources, source],
				page: 1,
			}),
		[params.sources, setParams],
	);

	const handleTypeSelect = useCallback(
		(type: string) =>
			setParams({
				type: params.type.includes(type)
					? params.type.filter((value) => value !== type)
					: [...params.type, type],
				page: 1,
			}),
		[params.type, setParams],
	);

	const handleStudySelect = useCallback(
		(study: string) =>
			setParams({
				study: params.study.includes(study)
					? params.study.filter((value) => value !== study)
					: [...params.study, study],
				page: 1,
			}),
		[params.study, setParams],
	);

	/** Drops every place chosen on the map, countries of either kind and institutions, and keeps the other filters. */
	const handleCountriesClear = useCallback(() => {
		setParams({ country: [], author_country: [], institution: [] });
	}, [setParams]);

	// Each tag filter's ticks, its defaults where the address says nothing.
	const tagTicks = useMemo(() => tagSelections(params.tags, filters.tagFilters), [filters.tagFilters, params.tags]);
	const handleTagSelect = useCallback(
		(filterId: string, tag: string) => {
			const ticked = tagTicks[filterId] ?? [];
			const next = { ...tagTicks, [filterId]: ticked.includes(tag) ? ticked.filter((value) => value !== tag) : [...ticked, tag] };
			setParams({ tags: tagParam(next, filters.tagFilters), page: 1 });
		},
		[filters.tagFilters, setParams, tagTicks],
	);
	// Puts a filter a reader emptied back to the library's defaults.
	const handleTagReset = useCallback(
		(filterId: string) => {
			const filter = filters.tagFilters.find((candidate) => candidate.id === filterId);
			setParams({ tags: tagParam({ ...tagTicks, [filterId]: [...(filter?.defaults ?? [])] }, filters.tagFilters), page: 1 });
		},
		[filters.tagFilters, setParams, tagTicks],
	);
	const collectionMatch = collectionsMatch(params.match, filters);
	// The library's own choice stays out of the address.
	const handleCollectionsMatch = useCallback(
		(match: CollectionsMatch) => setParams({ match: match === filters.collectionsMatch.default ? "" : match, page: 1 }),
		[filters.collectionsMatch.default, setParams],
	);

	const handleClearFilters = useCallback(() => setParams(NO_FILTERS), [setParams]);

	const { data: facetsData } = useSWR<FacetsGetResponse>(
		showFilters ? buildFacetsQuery(runtimeParams) : null,
		fetcher,
		SWR_OPTIONS,
	);

	const hasSections = hasCollectionSections(config);
	const { data: tree, error: collectionsError, isLoading: isCollectionsLoading } = useSWR<CollectionsGetResponse>(
		hasSections && (showFilters || (!admin && selectedCollections.length > 0)) ? "/collections" : null,
		fetcher,
		SWR_OPTIONS,
	);
	// A saved address may still have a chip to clear even with no sections.
	const collectionsData = hasSections ? tree : NO_COLLECTIONS;

	const { data: sourcesData, error: sourcesError } = useSWR<SourcesGetResponse>(
		filters.sources.enabled && (showFilters || (!admin && runtimeParams.sources.length > 0)) ? "/sources" : null,
		fetcher,
		SWR_OPTIONS,
	);

	const hierarchy = useMemo(() => {
		if (!collectionsData) return [];
		return buildHierarchy(collectionsData.collections);
	}, [collectionsData]);

	const handleCheckboxChange = useCallback(
		(key: string) => {
			let newSelectedCollections: string[];

			if (key === "") {
				newSelectedCollections = [];
			} else {
				const alreadySelected = selectedCollections.includes(key);

				if (alreadySelected) {
					const removed = collectionBranchKeys(collectionsData?.collections ?? [], [key]);
					newSelectedCollections = selectedCollections.filter((k) => !removed.has(k));
				} else {
					newSelectedCollections = [...selectedCollections, key];
				}
			}

			setParams({ collections: newSelectedCollections, page: 1 });
		},
		[selectedCollections, collectionsData, setParams],
	);

	return {
		prepareExplore,
		exploreRequested,
		addressParams: params,
		setParams,
		queryParams: runtimeParams,
		searchParams,
		pathName: pathname,
		handlePageChange,
		handleSortChange,
		handleScopeChange,
		handleSearchChange,
		noteTypedSearch,
		readTypedSearch,
		handleRangeChange,
		handleCollectionSelect,
		handleAuthorSelect,
		handleInstitutionSelect,
		handleCountrySelect,
		handleAuthorCountrySelect,
		handleCountriesClear,
		handleTopicsChange,
		handleSourceSelect,
		handleTypeSelect,
		handleStudySelect,
		handleClearFilters,
		handleCheckboxChange,
		tagTicks,
		handleTagSelect,
		handleTagReset,
		collectionMatch,
		handleCollectionsMatch,
		collectionsData,
		// Undefined while the names load; a library whose names can't load offers no source filter.
		sources: sourcesData?.sources ?? (sourcesError ? [] : undefined),
		collectionsError,
		isCollectionsLoading,
		hierarchy,
		selectedCollections,
		facetDistribution: facetsData?.facetDistribution,
		facetTotals: facetsData?.totals,
	};
}

/**
 * The places chosen after choosing `place`: a chosen place is dropped with the places inside it, any other added. A list
 * (a place with the region path leading to it) is judged by its last place, and adds the whole path.
 */
function toggledPlaces(current: string[], place: string | string[]) {
	const last = Array.isArray(place) ? place[place.length - 1] : place;
	if (current.includes(last)) return current.filter((chosen) => chosen !== last && !chosen.startsWith(last));
	return [...new Set([...current, ...(Array.isArray(place) ? place : [place])])];
}
