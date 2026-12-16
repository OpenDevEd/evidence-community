"use client";

import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { ArrowDown01Icon, Cancel01Icon, FilterIcon, ListViewIcon, PathfinderIntersectIcon, PathfinderUniteIcon } from "@hugeicons/core-free-icons";
import {
	Accordion,
	AccordionItem,
	AutocompleteItem,
	AutocompleteSection,
	Listbox,
	ListboxItem,
} from "@nextui-org/react";
import { twMerge } from "@/lib/tw-merge";
import { Skeleton } from "../../nextui/Skeleton";
import CollectionCategory from "./CollectionCategory";
import {
	Collection,
	CollectionsGetResponse,
} from "@/app/api/collections/types";
import { Autocomplete } from "../../nextui/Autocomplete";
import { createContext, Fragment, type ReactNode, useContext, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { COUNTRIES, COUNTRY_PARAMS } from "@/constants/misc";
import type { FacetDistribution } from "@/lib/search-engine";
import { useFormatter, useTranslations } from "next-intl";
import { CacheContext, useFilterValues } from "@/context/Providers";
import { searchParamsLoader } from "@/lib/searchParams";
import { inferParserType } from "nuqs";
import {
	FacetListItem,
	useFacetList,
	useFacetListRaw,
} from "@/hooks/useFacetList";
import Image from "next/image";
import {
	getCountryAncestry,
	getCountryInfo,
	localizeOrUseIfCapitalized,
} from "@/lib/utils";
import { Button } from "../../nextui/Button";
import { InstitutionLogo } from "@/components/library/LibraryIdentity";
import {
	findInstitutionWithLogo,
	INSTITUTION_FILTER_FIELD,
} from "@/config/library-config/institutions";
import {
	useLibraryConfig,
	useLibraryFeature,
} from "@/context/LibraryConfigProvider";
import { YearFilter } from "./YearFilter";
import { useTopicTree } from "@/lib/topics/client";
import type { TopicTreeNode } from "@/lib/topics/contract";
import { topicAncestry, toggleTopicSelection, withoutBareRoots } from "@/lib/topics/selection";
import { TruncatedText } from "@/components/nextui/TruncatedText";
import { readLargeText } from "@/hooks/useMedia";
import { useFiltersContext } from "@/context/FiltersProvider";
import { ResultsOverview, shareOf, useFacetTotal, useMostCitedSettled } from "./ResultsOverview";
import { SIDEBAR_GREY } from "./SidebarCard";
import { FacetOption, ShareRing } from "./FacetOption";
import { useOfferedSources, useSourcesLabel } from "./sources";
import { SOURCES_FIELD } from "@/lib/search-filter-constants";
import type { PublicSource } from "@/app/api/sources/types";
import { tagFacetKey, tagFilterOptions } from "@/lib/tag-filters";
import { Tab, Tabs } from "@/components/nextui/Tabs";
import { childrenByParent, collectionSections, collectionSelection } from "@/lib/collections";
import type { CollectionsMatch } from "@/lib/collections-match";

const UNCATEGORIZED_SECTION = "Uncategorized";

function searchedFacetItems(
	list: FacetListItem[],
	searchList: FacetListItem[] | undefined,
	search: string,
) {
	if (search.length === 0) return list;
	const query = search.toLowerCase();
	return (searchList ?? list).filter((item) =>
		item.label.toLowerCase().includes(query),
	);
}

/** An option with its figures at a glance: its count and share of the results, and a bar against the largest option. */
function FacetPicker({
	label,
	placeholder,
	selectedKey,
	onSelectionChange,
	list,
	facetDistribution,
	facetName,
	searchList,
	fixedHeight = false,
	total,
}: {
	label: string;
	placeholder: string;
	selectedKey: string | null | string[];
	list: FacetListItem[];
	onSelectionChange?: (value: any | null) => void;
	facetDistribution?: FacetDistribution | undefined;
	facetName?: string;
	searchList?: FacetListItem[];
	fixedHeight?: boolean;
	/** How many results there are, for each option's share of them. */
	total?: number;
}) {
	const tLabels = useTranslations("statistics");
	const format = useFormatter();
	const isMultiSelect = Array.isArray(selectedKey);
	// On a phone at large text a name takes two lines, and every row grows with the text: a virtualized list places its
	// rows a fixed height apart (two lines of the name, its bar and the row's padding come to 3.75rem). Read as the list
	// opens and kept while it's open, since the virtualizer keeps the row height it opened with.
	const [{ rem, phone }, setText] = useState({ rem: 16, phone: false });
	const [search, setSearch] = useState("");
	const displayedList = searchedFacetItems(list, searchList, search);

	const groupedBySection = displayedList.reduce(
		(acc, item) => {
			if (!acc[item.section || UNCATEGORIZED_SECTION]) {
				acc[item.section || UNCATEGORIZED_SECTION] = [];
			}
			acc[item.section || UNCATEGORIZED_SECTION].push(item);
			return acc;
		},
		{} as Record<string, FacetListItem[]>,
	);

	const allSectionNames = Object.keys(groupedBySection);
	const countOf = (item: FacetListItem) =>
		item.count ?? (facetName ? facetDistribution?.[facetName]?.[item.key] ?? 0 : 0);
	// Each option's bar is measured against the largest option on show; headings carry a ring instead.
	const largest = Math.max(1, ...displayedList.filter((item) => !item.hide && !item.hideCount && !item.emphasis).map(countOf));
	const arrowSlot = displayedList.some((item) => item.showArrow);

	return (
		<div className="w-full flex flex-col gap-2" onKeyDownCapture={(event) => {
			// Found here rather than through a ref: a ref in inputProps replaces the
			// one React Aria uses to keep the input visible while the list is open.
			const picker = event.currentTarget;
			if (event.key === "Escape") requestAnimationFrame(() => picker.querySelector("input")?.focus({preventScroll: true}));
		}}>
			{/* <div className="text-lg font-medium text-black/80 dark:text-white/80 flex">
				<span>{label}</span>
			</div> */}
			<div className="text-lg font-medium text-black/80 dark:text-white/80 flex">
				<Autocomplete
					className="flex-1"
					classNames={
						fixedHeight ? { listboxWrapper: "h-64" } : undefined
					}
					isVirtualized={fixedHeight ? false : undefined}
					popoverProps={{ shouldCloseOnScroll: false }}
					onOpenChange={(open) => {
						if (open) setText(readLargeText());
					}}
					placeholder={placeholder}
					label={label}
					key={label}
					fullWidth={true}
					scrollShadowProps={{
						isEnabled: false,
						size: 0,
						className: "scroll-py-0",
					}}
					selectedKey={isMultiSelect ? null : selectedKey}
					inputValue={search}
					onSelectionChange={(key) => {
						if (isMultiSelect && key === null) return;
						const item = displayedList!.find(
							(item) => item.key === key,
						);
						const functionToCall =
							item?.onSelectionChange || onSelectionChange;
						if (functionToCall) {
							if (item?.query) {
								functionToCall(item.query);
							} else {
								functionToCall(key);
							}
							setSearch("");
						}
					}}
					inputProps={{
						classNames: {
							inputWrapper:
								"bg-card_light dark:bg-card border-small border-black/10 dark:border-white/10 rounded-2xl",
							input: twMerge(
								"placeholder:text-black/60 dark:placeholder:text-white/40 text-base lg:text-small",
								isMultiSelect &&
									selectedKey.length > 0 &&
									"placeholder:text-black dark:placeholder:text-white",
							),
						},
					}}
					defaultFilter={(textValue, inputValue) => {
						return true;
					}}
					onInputChange={(value) => {
						setSearch(value);
					}}
					disabledKeys={allSectionNames.map(
						(name) => `section-${name}`,
					)}
					// startContent={
					// 	isMultiSelect && selectedKey.length > 0 ? (
					// 		<div className="flex gap-2 has-[div]:mr-0 has-[div]:ml-0 ltr:-ml-1 rtl:-mr-1">
					// 			{selectedKey
					// 				.map((key) => {
					// 					const startContent = list.find(
					// 						(item) => item.key === key
					// 					)?.startContent;
					// 					if (!startContent) return null;
					// 					return (
					// 						<div className="" key={key}>
					// 							{startContent}
					// 						</div>
					// 					);
					// 				})
					// 				.filter((item) => item !== null)}
					// 		</div>
					// 	) : (
					// 		list.find((item) => item.key === selectedKey)
					// 			?.startContent
					// 	)
					// }
					itemHeight={phone ? Math.ceil(rem * 3.75) : 48}
				>
					{Object.entries(groupedBySection).map(
						([section, items]) => (
							<Fragment key={`section-group-${section}`}>
								{allSectionNames.length > 1 && (
									<AutocompleteItem
										startContent={
											<HugeiconsIcon
												icon={ListViewIcon}
												className="size-8"
											/>
										}
										key={`section-${section}`}
										className="opacity-100"
										description={tLabels("items3", { length: items.length })}
										isReadOnly
									>
										{tLabels.has(`facet${section}` as never) ? tLabels(`facet${section}` as never) : section}
									</AutocompleteItem>
								)}
								{items
									.map((itemAny: any) => {
										const item = itemAny as FacetListItem;
										if (item.hide) return null;
										// An option with no results is left out, unless it is chosen and so needs a way back.
										const chosen = isMultiSelect && (item.isSelected ?? selectedKey.includes(item.key));
										if (!chosen && (item.hideCount ? item.noteCount === 0 : countOf(item) === 0)) return null;
										return (
											<AutocompleteItem
												startContent={item.startContent}
												aria-label={item.label}
												key={item.key}
												classNames={{ title: "min-w-0 w-full", selectedIcon: "hidden" }}
												style={item.style}
												textValue={item.label}
											>
												<FacetOption
													label={item.label}
													count={item.hideCount ? null : countOf(item)}
													largest={largest}
													share={!item.hideCount && total ? shareOf(format, countOf(item), total) : null}
													shareValue={!item.hideCount && total ? countOf(item) / total : null}
													arrowSlot={arrowSlot}
													arrow={item.showArrow ? (item.isSelected ? "open" : "closed") : null}
													note={item.note}
													emphasis={item.emphasis}
													selected={chosen}
													lines={phone ? 2 : 1}
												/>
											</AutocompleteItem>
										);
									})
									.filter((item) => item !== null)}
							</Fragment>
						),
					)}
				</Autocomplete>
			</div>
		</div>
	);
}

/**
 * A section of a tree: a ring filled to its share of the results, its name, and its share and count. A long name
 * wraps, with the ring and figures on its first line; a narrow sidebar leaves the share's figure out and keeps the ring.
 */
function SectionTitle({ name, count, total, childCount, childCountKey }: { name: string; count: number; total?: number; childCount: number; childCountKey: ChildCountKey }) {
	const format = useFormatter();
	const t = useTranslations("sidebar");
	return (
		<span className="@container block w-full min-w-0">
			{/* Each mark sits on the name's first line (2xl: a 32px line). */}
			<span className="flex w-full min-w-0 items-start gap-3">
				{total ? <span className="mt-1.5 flex shrink-0"><ShareRing share={count / total} /></span> : null}
				<span className="min-w-0 flex-1 break-words">{name}</span>
				<span className="sr-only">
					{t(childCountKey, { count: childCount })}
				</span>
				{total ? <span className="mt-2.5 hidden shrink-0 text-sm tabular-nums text-black/60 dark:text-white/60 @[20rem]:block">{shareOf(format, count, total)}</span> : null}
				<span className="mt-1.5 shrink-0 text-right text-base font-semibold tabular-nums text-black dark:text-white">{format.number(count)}</span>
			</span>
		</span>
	);
}

/** How a section says how many of its children have results: collections, a topic domain's fields, or sources. */
type ChildCountKey = "collectionCount" | "fieldCount" | "sourceCount";

function InnerCollectionList({
	data,
	facetDistribution,
	handleCheckboxChange,
	handleCountrySelect,
	selectedCollections,
	hierarchy,
	total,
	childCountKey = "collectionCount",
}: {
	/** How a section says how many of its children have results. */
	childCountKey?: ChildCountKey;
	data: CollectionsGetResponse | undefined;
	facetDistribution: FacetDistribution | undefined;
	handleCheckboxChange: (key: string) => void;
	handleCountrySelect: (country: string) => void;
	selectedCollections: string[];
	hierarchy: Collection[];
	/** How many results there are, for each row's share of them. */
	total?: number;
}) {
	const { filters } = useLibraryConfig();
	const defaultExpanded = filters.collectionsExpanded;
	const { accordionGlobalExpanded, setAccordionGlobalExpanded } =
		useContext(CacheContext);

	const t = useTranslations("ui");
	const collections = data?.collections;
	const facets = facetDistribution?.collectionsAncestry;
	const { displayedCollections, counts } = useMemo(
		() => collectionSections(collections, hierarchy, facets),
		[collections, hierarchy, facets],
	);
	const selection = useMemo(
		() => collectionSelection(hierarchy, selectedCollections),
		[hierarchy, selectedCollections],
	);
	const sectionCount = (key: string) => counts[key] ?? 0;

	return displayedCollections.length > 0 ? (
		<Accordion
			defaultSelectedKeys={
				accordionGlobalExpanded
					? Object.keys(accordionGlobalExpanded)
					: defaultExpanded
						? hierarchy.map((c) => c.key)
						: []
			}
			onSelectionChange={(keys) => {
				setAccordionGlobalExpanded(Object.fromEntries(Array.from(keys, key => [key, true])));
			}}
			selectionMode="multiple"
			fullWidth={false}
			variant="shadow"
			className="bg-card_light dark:bg-card p-6 rounded-xl rounded-t-none shadow-none"
			itemClasses={{
				// The title takes the row's width and no more, so a long name truncates instead of pushing the figures out.
				titleWrapper: "min-w-0 flex-1",
				title: "w-full min-w-0 text-black/80 dark:text-white/80 font-base text-2xl",
				// The chevron sits on the name's first line with the figures, however many lines the name takes.
				indicator: "self-start mt-2 text-black/80 dark:text-white/80",
				trigger: "p-0 items-start",
				base: "mb-4 last:mb-0",
				content: "py-0 pt-2",
			}}
			showDivider={false}
		>
			{displayedCollections.map((collection) => (
				<AccordionItem
					key={collection.key}
					aria-label={collection.title || collection.name || undefined}
					title={
						<SectionTitle
							name={collection.title || collection.name || collection.key}
							count={sectionCount(collection.key)}
							total={total}
							childCount={(collection.children ?? []).filter((child) => sectionCount(child.key) > 0).length}
							childCountKey={childCountKey}
						/>
					}
				>
					<CollectionCategory
						collection={collection}
						selection={selection}
						handleCheckboxChange={handleCheckboxChange}
						counts={counts}
						total={total}
					/>
				</AccordionItem>
			))}
		</Accordion>
	) : (
		<TreeNotice>
			<HugeiconsIcon
				icon={Cancel01Icon}
				className="stroke-current size-6"
			/>
			<span>{t("noFacetsFound")}</span>
		</TreeNotice>
	);
}

/** A tree's place when it has nothing to show, in a card of its own. */
function TreeNotice({ children }: { children: React.ReactNode }) {
	return (
		<div className="text-lg bg-card_light dark:bg-card p-6 rounded-xl shadow-none text-black/80 dark:text-white/80 font-medium flex justify-center items-center gap-2 select-none">
			{children}
		</div>
	);
}

function CountryParser(
	queryParams: inferParserType<typeof searchParamsLoader>,
	countryCanditate: string,
	appendPath: boolean = false,
	queryParam?: keyof inferParserType<typeof searchParamsLoader>,
	onSelectionChange?: (value: any | null) => void,
): FacetListItem | null {
	const country = appendPath
		? COUNTRY_PARAMS[countryCanditate]
		: countryCanditate;

	if (!country) {
		return null;
	}

	const { countryName, label, numberOfParts, countryCode } =
		getCountryInfo(country);
	const ancestry = getCountryAncestry(country);
	const queryParamValue = queryParams[queryParam || "country"];
	const parent = ancestry[ancestry.length - 2];
	const isSelected =
		queryParamValue && Array.isArray(queryParamValue)
			? queryParamValue.includes(country)
			: false;
	const isParentSelected =
		parent && queryParamValue && Array.isArray(queryParamValue)
			? queryParamValue.includes(parent)
			: true;

	return {
		key: country,
		countKey: countryCanditate,
		label,
		startContent: countryName && (
			<div className="flex size-5 aspect-square justify-center items-center gap-2">
				<Image
					unoptimized
					src={`https://flagcdn.com/w40/${countryCode.toLowerCase()}.png`}
					alt={countryCode}
					width={20}
					height={20}
					className="size-full object-contain"
					objectFit="contain"
				/>
			</div>
		),
		style: {
			paddingLeft: `${numberOfParts * 1.5 + 0.5}rem`,
		},
		// A region's count would add up its countries, counting a publication about two of them twice. A chosen country
		// keeps its count: the option hides its figures itself, and keeps their room.
		hideCount: ancestry.length <= 2,
		hide: !isParentSelected,
		query: ancestry,
		onSelectionChange,
		section: "Countries",
		isSelected,
	};
}

function InstitutionParser(
	institution: string,
	queryParams: inferParserType<typeof searchParamsLoader>,
	onSelectionChange?: (value: any | null) => void,
): FacetListItem {
	const isSelected = queryParams.institution.includes(institution);

	return {
		key: institution,
		label: institution,
		onSelectionChange,
		section: "Institutions",
		isSelected,
	};
}

function TopicFilter({
	counts,
	onChange,
	selected,
	total,
}: {
	total: number;
	counts: Record<string, number> | undefined;
	onChange: (topics: string[]) => void;
	selected: string[];
}) {
	const tree = useTopicTree();
	const t = useTranslations("sidebar");

	if (tree.error) {
		return (
			<div
				role="status"
				className="flex items-center gap-2 text-sm text-black/55 dark:text-white/55"
			>
				<span>{t("topicsFailed")}</span>
				<Button
					size="xs"
					variant="transparent"
					onPress={() => void tree.mutate()}
				>
					{t("tryAgain")}
				</Button>
			</div>
		);
	}

	const nodes = tree.data?.nodes ?? [];
	const byId = new Map(nodes.map((node) => [node.id, node]));
	// Topics without results under the other filters are left out.
	const shown = nodes
		.filter((node) => (counts?.[node.id] ?? 0) > 0)
		.map((node) => {
			const lineage = topicAncestry(node.id, byId);
			return {
				node,
				depth: lineage.length,
				path: lineage.map((id) => byId.get(id)!.name).join(" > "),
			};
		})
		.sort((left, right) => left.path.localeCompare(right.path));
	const children = childrenByParent(shown, entry => entry.node.parent);
	const chosen = new Set(selected);
	const fieldsOf = (id: string) => children.get(id)?.length ?? 0;
	const row = (node: TopicTreeNode, depth: number | null): FacetListItem => ({
		key: node.id,
		label: node.name,
		...(depth !== null && node.parent === null
			? { emphasis: true, note: t("fieldCount", { count: fieldsOf(node.id) }) }
			: {}),
		count: counts?.[node.id],
		showArrow: depth !== null && children.has(node.id),
		style:
			depth === null
				? undefined
				: { paddingLeft: `${depth * 1.25 - 0.75}rem` },
		isSelected: chosen.has(node.id),
		hide:
			depth !== null &&
			Boolean(node.parent && !chosen.has(node.parent)),
		onSelectionChange: () =>
			onChange(toggleTopicSelection(selected, node.id, nodes)),
	});

	return (
		<FacetPicker
			fixedHeight
			total={total}
			label={t("topics")}
			placeholder={t("selectTopics")}
			selectedKey={selected}
			list={shown.map(({ node, depth }) => row(node, depth))}
			searchList={shown.map(({ node }) => row(node, null))}
		/>
	);
}

/** A tree of named nodes shaped as the collection tree the accordion reads: each root is a section. */
function asCollectionTree(nodes: readonly Pick<TopicTreeNode, "id" | "name" | "parent">[]) {
	const children = childrenByParent(nodes, node => node.parent);
	const flat: Collection[] = [];
	// Topics and sources have no other collection fields.
	const toCollection = (node: (typeof nodes)[number], level: number, root: string): Collection => {
		const shaped = {
			key: node.id,
			name: node.name,
			parentCollection: node.parent,
			level,
			originalFacet: root,
			children: (children.get(node.id) ?? []).map((child) => toCollection(child, level + 1, root)),
		} as unknown as Collection;
		flat.push(shaped);
		return shaped;
	};
	return {
		hierarchy: (children.get(null) ?? []).map((root) => toCollection(root, 0, root.id)),
		collections: flat,
	};
}

/**
 * Topics in the collections' place, for a library without collections: each domain is a section and its fields,
 * subfields and topics open under it, through the same tree and counts the collections use.
 */
function TopicTree({
	counts,
	onChange,
	selected,
	total,
}: {
	total: number;
	counts: Record<string, number> | undefined;
	onChange: (topics: string[]) => void;
	selected: string[];
}) {
	const tree = useTopicTree();
	const nodes = useMemo(() => tree.data?.nodes ?? [], [tree.data]);
	const { hierarchy, collections } = useMemo(() => asCollectionTree(nodes), [nodes]);

	if (tree.error) return <TopicsFailed onRetry={() => void tree.mutate()} />;
	// Nothing until the catalog arrives, rather than a moment of "no topics".
	if (!tree.data) return null;
	return (
		<InnerCollectionList
			data={{ collections }}
			facetDistribution={{ collectionsAncestry: counts ?? {} }}
			handleCheckboxChange={(id) => onChange(withoutBareRoots(toggleTopicSelection(selected, id, nodes), nodes))}
			handleCountrySelect={() => undefined}
			// A domain is its section's heading, never a box inside it, though choosing a field chooses its domain too.
			selectedCollections={selected.filter((id) => !hierarchy.some((root) => root.key === id))}
			hierarchy={hierarchy}
			total={total}
			childCountKey="fieldCount"
		/>
	);
}

/** The sources' section in a tree: it heads the library's sources and is never chosen itself. */
const SOURCES_SECTION = "#sources";

/**
 * The library's sources in the collections' place, for a library without collections: one section under the name the
 * library gives its sources, each source a choice in it with how many results it holds.
 */
function SourceTree({ sources, total }: { sources: PublicSource[]; total: number }) {
	const label = useSourcesLabel();
	const { facetDistribution, queryParams, handleSourceSelect } = useFiltersContext();
	const { hierarchy, collections } = useMemo(
		() => asCollectionTree([
			{ id: SOURCES_SECTION, name: label, parent: null },
			...sources.map((source) => ({ id: source.key, name: source.name, parent: SOURCES_SECTION })),
		]),
		[label, sources],
	);
	return (
		<InnerCollectionList
			data={{ collections }}
			// A record can be in several sources, so the section stands for all the results rather than a sum.
			facetDistribution={{ collectionsAncestry: { ...facetDistribution?.[SOURCES_FIELD], [SOURCES_SECTION]: total } }}
			handleCheckboxChange={handleSourceSelect}
			handleCountrySelect={() => undefined}
			selectedCollections={queryParams.sources}
			hierarchy={hierarchy}
			total={total}
			childCountKey="sourceCount"
		/>
	);
}

/** The library's sources among the other filters, when collections hold the place under them. */
function SourceFilter({ sources }: { sources: PublicSource[] }) {
	const label = useSourcesLabel();
	const { facetDistribution, queryParams, handleSourceSelect } = useFiltersContext();
	const total = useFacetTotal(SOURCES_FIELD);
	return (
		<FacetPicker
			total={total}
			label={label}
			placeholder={label}
			selectedKey={queryParams.sources}
			onSelectionChange={handleSourceSelect}
			facetDistribution={facetDistribution}
			facetName={SOURCES_FIELD}
			list={sources.map((source) => ({ key: source.key, label: source.name, isSelected: queryParams.sources.includes(source.key) }))}
		/>
	);
}

/**
 * A filter by place: continents and regions that open to their countries, each with how many results it has. `facet` is
 * the counted field (the country focus, or the authors' countries) and `queryParam` the address list it chooses into.
 */
function PlaceFilter({ facet, queryParam, label, placeholder, queryParams, onSelect, facetDistribution, total }: { facet: "country" | "authorCountry"; queryParam: "country" | "author_country"; label: string; placeholder: string; queryParams: inferParserType<typeof searchParamsLoader>; onSelect: (country: string) => void; facetDistribution: FacetDistribution | undefined; total: number | undefined }) {
	const sidebar = useTranslations("sidebar");
	const [countries] = useFacetList(
		facetDistribution!,
		facet,
		(country) => CountryParser(queryParams, country, false, queryParam, onSelect),
		(a, b) => a.localeCompare(b),
	);
	// A region's count would add up its countries, counting a publication about two of them twice, so a region says
	// how many of its countries have results instead.
	const countriesWithNotes = useMemo(
		() =>
			countries.map((item) => {
				if (!item.hideCount || item.key.split(" > ").length > 2) return item;
				const found = Object.entries(facetDistribution?.[facet] ?? {}).filter(
					([path, count]) => count > 0 && path.startsWith(`${item.key} > `) && /^[A-Z]{2}$/.test(path.split(" > ").pop() ?? ""),
				).length;
				return { ...item, note: sidebar("countryCount", { count: found }), noteCount: found, emphasis: !item.key.includes(" > ") };
			}),
		[countries, facet, facetDistribution, sidebar],
	);
	const [uncategorized] = useFacetList(
		facetDistribution!,
		`${facet}_uncategorized`,
		(country) => CountryParser(queryParams, country, true, queryParam, onSelect),
		(a, b) => a.localeCompare(b),
	);
	return (
		<FacetPicker
			total={total}
			label={label}
			placeholder={placeholder}
			selectedKey={queryParams[queryParam]}
			onSelectionChange={onSelect}
			facetDistribution={facetDistribution}
			list={countriesWithNotes}
			facetName={facet}
			searchList={uncategorized.map((item) => ({ ...item, hide: false }))}
		/>
	);
}

/** The place filters, where the library offers them: where records are about (country focus), and where their authors work. */
function PlaceFilters({ queryParams, onCountry, facetDistribution, total }: { queryParams: inferParserType<typeof searchParamsLoader>; onCountry: (country: string) => void; facetDistribution: FacetDistribution | undefined; total: number | undefined }) {
	const t = useTranslations("ui");
	const { handleAuthorCountrySelect } = useFiltersContext();
	const enabled = useLibraryFeature("countryFocus");
	const { authorCountries } = useFilterValues();
	if (!enabled) return null;
	const shared = { queryParams, facetDistribution, total, placeholder: t("countryFilterDescription") };
	return (
		<>
			<PlaceFilter facet="country" queryParam="country" label={t("countryFilter")} onSelect={onCountry} {...shared} />
			{/* Left out where no record has an author's country, such as a Zotero group: it would offer nothing. */}
			{authorCountries && <PlaceFilter facet="authorCountry" queryParam="author_country" label={t("authorCountries")} onSelect={handleAuthorCountrySelect} {...shared} />}
		</>
	);
}

/** Whether readers can filter by topic: the library uses topics and some public record has one. */
function useTopicFilter() {
	const { topics } = useLibraryConfig();
	const values = useFilterValues();
	return topics.enabled && values.topics;
}

/** The sources and topics offered among the filters: those that are not the tree below them. */
function useFilterPickers(slot: TreeSlot, sources: PublicSource[]) {
	const topicFilter = useTopicFilter();
	return { sourcePicker: sources.length > 0 && slot !== "sources", topicPicker: topicFilter && slot !== "topics" };
}

/** What takes the place under the filter card: the collections, else the sources, else the topics. */
type TreeSlot = "collections" | "sources" | "topics" | null;

function treeSlot(collections: boolean, sources: boolean, topics: boolean): TreeSlot {
	if (collections) return "collections";
	if (sources) return "sources";
	return topics ? "topics" : null;
}

/** The tag filters the owner put under More filters, as pickers, rather than in cards of their own. */
function useTagPickers(facetDistribution: FacetDistribution | undefined, total: number) {
	const { filters } = useLibraryConfig();
	const { tagTicks, handleTagSelect, facetTotals } = useFiltersContext();
	const pickerTagFilters = useMemo(() => filters.tagFilters.filter((filter) => filter.enabled && filter.placement === "picker"), [filters.tagFilters]);
	const tagPickers = useMemo(() => pickerTagFilters.map((filter) => {
		const ticked = tagTicks[filter.id] ?? [];
		const list = tagFilterOptions(filter, facetDistribution?.[tagFacetKey(filter.id)], ticked).map((option) => ({
			key: option.tag,
			label: option.label,
			count: option.count,
			isSelected: ticked.includes(option.tag),
			onSelectionChange: () => handleTagSelect(filter.id, option.tag),
		}));
		return <FacetPicker key={`tag-${filter.id}`} total={facetTotals?.[tagFacetKey(filter.id)] ?? total} label={filter.label} placeholder={filter.label} selectedKey={ticked} list={list} />;
	}), [facetDistribution, facetTotals, handleTagSelect, pickerTagFilters, tagTicks, total]);
	return { pickerCount: pickerTagFilters.length, tagPickers };
}

function FiltersList({
	queryParams,
	handleCountrySelect,
	handleInstitutionSelect,
	handleTopicsChange,
	facetDistribution,
	slot,
	sources,
}: {
	queryParams: inferParserType<typeof searchParamsLoader>;
	handleCountrySelect: (country: string) => void;
	handleInstitutionSelect: (institution: string) => void;
	handleTopicsChange: (topics: string[]) => void;
	facetDistribution: FacetDistribution | undefined;
	/** What is a tree below the filters; the sources and topics that are not are pickers among them. */
	slot: TreeSlot;
	sources: PublicSource[];
}) {
	const { filters } = useLibraryConfig();
	const { sourcePicker, topicPicker } = useFilterPickers(slot, sources);
	const isInstitutionEnabled = filters.institution.mode !== "hidden";
	const total = useFacetTotal("*");
	// Topics are counted without the topic filter, so their shares are out of the results without it.
	const topicTotal = useFacetTotal("topicAncestors");
	const isCountryFocusEnabled = useLibraryFeature("countryFocus");
	const { pickerCount, tagPickers } = useTagPickers(facetDistribution, total);

	const enabledCount = [
		isInstitutionEnabled,
		isCountryFocusEnabled,
		sourcePicker,
		topicPicker,
	].filter(Boolean).length + pickerCount;

	const t = useTranslations("ui");

	const [institutions] = useFacetList(
		facetDistribution!,
		INSTITUTION_FILTER_FIELD,
		(institution) =>
			InstitutionParser(
				institution,
				queryParams,
				handleInstitutionSelect,
			),
	);
	const institutionLabel = localizeOrUseIfCapitalized(
		filters.institution.label,
		t,
	);

	const placeFilters = <PlaceFilters queryParams={queryParams} onCountry={handleCountrySelect} facetDistribution={facetDistribution} total={total} />;

	const institutionFilter = useMemo(() => {
		return (
			isInstitutionEnabled && (
				<FacetPicker
					key="institution-filter"
					total={total}
					label={institutionLabel}
					placeholder={institutionLabel}
					selectedKey={queryParams.institution}
					onSelectionChange={handleInstitutionSelect}
					facetDistribution={facetDistribution}
					list={institutions}
					facetName={INSTITUTION_FILTER_FIELD}
				/>
			)
		);
	}, [
		facetDistribution,
		handleInstitutionSelect,
		institutionLabel,
		institutions,
		isInstitutionEnabled,
		queryParams.institution,
		total,
	]);


	const moreFilters = useMemo(() => {
		return (
			<>
				{tagPickers}
				{institutionFilter}
				{placeFilters}
				{sourcePicker ? <SourceFilter sources={sources} /> : null}
				{topicPicker ? (
					<TopicFilter
						total={topicTotal}
						counts={facetDistribution?.topicAncestors}
						onChange={handleTopicsChange}
						selected={queryParams.topics}
					/>
				) : null}
			</>
		);
	}, [
		placeFilters,
		facetDistribution?.topicAncestors,
		handleTopicsChange,
		institutionFilter,
		queryParams.topics,
		sourcePicker,
		sources,
		tagPickers,
		topicPicker,
		topicTotal,
	]);

	return enabledCount > 1 ? <MoreFilters>{moreFilters}</MoreFilters> : moreFilters;
}
/** The filters in the grey card, under a heading that folds them away; it stays as the reader left it. */
function MoreFilters({ children }: { children: ReactNode }) {
	const t = useTranslations("ui");
	const { globalExpanded, setGlobalExpanded } = useContext(CacheContext);
	const isMoreFiltersOpen = globalExpanded["more-filters"] ?? true;
	const [moreFiltersMoving, setMoreFiltersMoving] = useState(false);
	const setIsMoreFiltersOpen = (value: boolean) => {
		setGlobalExpanded((prev: Record<string, boolean>) => ({
			...prev,
			["more-filters"]: value,
		}));
	};

	return (
		<div
			className="flex flex-col"
			role="region"
			aria-label={t("moreFilters")}
		>
			<div className="flex justify-between items-center gap-4 pt-4">
				<h4
					className="text-lg font-medium text-black/80 dark:text-white/80 flex"
					id="more-filters-heading"
				>
					{t("moreFilters")}
				</h4>
				<Button
					isIconOnly
					variant="light"
					size="sm"
					radius="full"
					className={twMerge(
						"text-black/80 dark:text-white/80",
						isMoreFiltersOpen && "rotate-180",
					)}
					onClick={() => setIsMoreFiltersOpen(!isMoreFiltersOpen)}
					aria-expanded={isMoreFiltersOpen}
					aria-controls="more-filters-content"
					aria-labelledby="more-filters-heading"
				>
					<HugeiconsIcon
						icon={ArrowDown01Icon}
						aria-hidden="true"
					/>
					<span className="sr-only">
						{isMoreFiltersOpen
							? t("collapseFilters")
							: t("expandFilters")}
					</span>
				</Button>
			</div>
			<AnimatePresence initial={false}>
				{isMoreFiltersOpen && (
					// Clipped only while it opens or closes: open, the fields' focus outlines and glow reach past its edges.
					<motion.div
						initial={{ height: 0 }}
						animate={{ height: "auto" }}
						// A closing section keeps the props it had, so its clip is part of the exit itself.
						exit={{ height: 0, overflow: "hidden" }}
						onAnimationStart={() => setMoreFiltersMoving(true)}
						onAnimationComplete={() => setMoreFiltersMoving(false)}
						className={twMerge("flex flex-col gap-4", moreFiltersMoving && "overflow-hidden")}
						id="more-filters-content"
						role="region"
						aria-labelledby="more-filters-heading"
					>
						<div className="flex flex-col gap-4 pt-4">
							{children}
						</div>
					</motion.div>
				)}
			</AnimatePresence>
		</div>
	);
}

/** The library page's highlights, rendered on the server, for both the sidebar and the Explore sheet. */
export const LibraryHighlightsSlot = createContext<ReactNode>(null);

/** The grey filter card: the year picker and the filter dropdowns. */
function FilterCard({ facetDistribution, range, onRangeChange, queryParams, handleCountrySelect, handleInstitutionSelect, handleTopicsChange, slot, sources }: { facetDistribution: FacetDistribution | undefined; range: string; onRangeChange: (start: string | null, end: string | null) => void; queryParams: inferParserType<typeof searchParamsLoader>; handleCountrySelect: (country: string) => void; handleInstitutionSelect: (institution: string) => void; handleTopicsChange: (topics: string[]) => void; slot: TreeSlot; sources: PublicSource[] }) {
	const { filters } = useLibraryConfig();
	const years = useMemo(() => Object.keys(facetDistribution?.year ?? {}).sort((left, right) => Number(right) - Number(left)), [facetDistribution]);
	return (
		// Nothing hangs under it when there is no tree, so it rounds its own foot.
		<section className={twMerge("w-full sm:rounded-t-2xl flex flex-col gap-2 p-6", SIDEBAR_GREY, !slot && "rounded-b-2xl")}>
			{filters.years.enabled && <YearFilter range={range} onRangeChange={onRangeChange} years={years} counts={facetDistribution?.year} />}
			<FiltersList
				queryParams={queryParams}
				handleCountrySelect={handleCountrySelect}
				handleInstitutionSelect={handleInstitutionSelect}
				handleTopicsChange={handleTopicsChange}
				facetDistribution={facetDistribution}
				slot={slot}
				sources={sources}
			/>
		</section>
	);
}

/** The collections tree, under the filter card. */
function CollectionsTreeSection(props: Omit<React.ComponentProps<typeof InnerCollectionList>, "total">) {
	const total = useFacetTotal("collectionsAncestry");
	return (
		<section className="w-full">
			<CollectionsMatchTabs />
			<InnerCollectionList {...props} total={total} />
		</section>
	);
}

/**
 * Whether ticked collections show the records in any of them or only those in all of them, at the head of the tree
 * wherever the library lets readers choose. A ticked child always narrows its ticked parent.
 */
function CollectionsMatchTabs() {
	const t = useTranslations("sidebar");
	const { filters } = useLibraryConfig();
	const { collectionMatch, handleCollectionsMatch } = useFiltersContext();
	if (!filters.collectionsMatch.readerSwitch) return null;
	return (
		// Sits on the seam between the filter card and the tree, half on each, taking no room of its own.
		<div className="relative z-10 h-0">
			<Tabs
				aria-label={t("collectionsMatch")}
				selectedKey={collectionMatch}
				onSelectionChange={(key) => handleCollectionsMatch(key as CollectionsMatch)}
				classNames={{
					base: "absolute end-6 top-0 w-auto -translate-y-1/2",
					tabList: "w-auto md:w-auto rounded-xl p-0.5 md:p-0.5 shadow-md",
					tab: "h-7 flex-initial rounded-lg px-2.5 md:px-2.5 py-0 md:py-0 text-xs md:text-xs",
					cursor: "rounded-lg",
				}}
			>
				<Tab key="any" title={<span className="flex items-center gap-1.5"><HugeiconsIcon icon={PathfinderUniteIcon} aria-hidden className="size-3.5" />{t("collectionsMatchAny")}</span>} />
				<Tab key="all" title={<span className="flex items-center gap-1.5"><HugeiconsIcon icon={PathfinderIntersectIcon} aria-hidden className="size-3.5" />{t("collectionsMatchAll")}</span>} />
			</Tabs>
		</div>
	);
}

/** A library's featured institution as a filter button over the filter card, when the library features one. */
function FeaturedInstitution({ chosen, onSelect, isModal }: { chosen: string[]; onSelect: (institution: string) => void; isModal: boolean }) {
	const t = useTranslations("ui");
	const { filters, institutions } = useLibraryConfig();
	if (filters.institution.mode !== "facet-with-featured-value") return null;
	const featured = filters.institution.featuredValue;
	if (!featured) return null;
	const isChosen = chosen.includes(featured);
	const logoUrl = findInstitutionWithLogo(institutions, featured)?.logoUrl;
	return (
		<div className={twMerge("w-full", isModal && "px-6")}>
			<Button
				color={isChosen ? "tertiary" : "secondary"}
				variant={isChosen ? "solid" : "flat"}
				onPress={() => onSelect(featured)}
				className="w-full flex justify-start mb-4"
				startContent={logoUrl ? <InstitutionLogo alt="" logoUrl={logoUrl} /> : undefined}
				endContent={<HugeiconsIcon icon={FilterIcon} className="size-5 ml-auto" />}
			>
				{t("filterBy")} {featured}
			</Button>
		</div>
	);
}

/** The topic catalog could not load: said in the tree's place, with a way to ask again, instead of an empty tree. */
function TopicsFailed({ onRetry }: { onRetry: () => void }) {
	const t = useTranslations("sidebar");
	return (
		<TreeNotice>
			<span role="status">{t("topicsFailed")}</span>
			<Button size="sm" onPress={onRetry}>{t("tryAgain")}</Button>
		</TreeNotice>
	);
}

/** The topic tree, in the collections' place, for a library without collections. */
function TopicTreeSection({ counts, onChange, selected }: { counts: Record<string, number> | undefined; onChange: (topics: string[]) => void; selected: string[] }) {
	const total = useFacetTotal("topicAncestors");
	const t = useTranslations("sidebar");
	return (
		<section className="w-full" aria-label={t("topics")}>
			<TopicTree total={total} counts={counts} onChange={onChange} selected={selected} />
		</section>
	);
}

/** The tree under the filter card, whichever holds the place. */
function SlotTree({ slot, sources, handleTopicsChange, queryParams, ...collections }: Omit<React.ComponentProps<typeof CollectionsTreeSection>, "facetDistribution"> & {
	slot: TreeSlot;
	sources: PublicSource[];
	facetDistribution: FacetDistribution | undefined;
	handleTopicsChange: (topics: string[]) => void;
	queryParams: inferParserType<typeof searchParamsLoader>;
}) {
	const sourcesTotal = useFacetTotal(SOURCES_FIELD);
	if (slot === "collections") return <CollectionsTreeSection {...collections} />;
	if (slot === "sources") {
		return (
			<section className="w-full">
				<SourceTree sources={sources} total={sourcesTotal} />
			</section>
		);
	}
	if (slot === "topics") {
		return <TopicTreeSection counts={collections.facetDistribution?.topicAncestors} onChange={handleTopicsChange} selected={queryParams.topics} />;
	}
	return null;
}

/** The cards under the filters: what the results are made of. In the Explore sheet they run edge to edge, as the filter card does. */
function SidebarCards({ facetDistribution, range, onRangeChange, queryParams, inExplore }: { facetDistribution: FacetDistribution | undefined; range: string; onRangeChange: (start: string | null, end: string | null) => void; queryParams: inferParserType<typeof searchParamsLoader>; inExplore: boolean }) {
	const { filters } = useLibraryConfig();
	const isAuthorFilterEnabled = useLibraryFeature("authorFilter");
	const { handleTypeSelect, handleStudySelect, handleAuthorSelect } = useFiltersContext();
	return (
		<div className="mt-4 flex flex-col gap-4">
			<ResultsOverview
				facetDistribution={facetDistribution}
				range={range}
				types={queryParams.type}
				studies={queryParams.study}
				author={queryParams.author}
				onRangeChange={onRangeChange}
				onTypeSelect={handleTypeSelect}
				onStudySelect={handleStudySelect}
				onAuthorSelect={handleAuthorSelect}
				showYears={filters.years.enabled}
				showAuthors={isAuthorFilterEnabled}
				inExplore={inExplore}
			/>
		</div>
	);
}

function filterPanelContent(isModal: boolean, ready: boolean, collections: boolean) {
	if (!isModal) return;
	// Fill the dialog without laying out each partial result. Its cards
	// stay mounted so their requests can all start together.
	if (!ready) return { content: "h-dvh [&>*]:hidden" };
	if (collections) return { content: "lg:min-h-screen" };
}

/** In Explore the filter panel scrolls under a fixed header. The library's
 * highlights follow the filters in the same scroll area. On the library page
 * they're already on screen while the counts load. */
function FiltersPanel({ isModal, ready, collections, children }: {
	isModal: boolean;
	ready: boolean;
	collections: boolean;
	children: ReactNode;
}) {
	const t = useTranslations("ui");
	const highlights = useContext(LibraryHighlightsSlot);
	const links = highlights && (
		<div className={twMerge("mt-4", isModal && "pb-6 [&_nav]:px-6")}>{highlights}</div>
	);
	return (
		<aside
			id="collections"
			aria-label={t("filtersAndCollectionsAriaLabel")}
			className={twMerge(
				"w-full z-20",
				isModal
					? "flex min-h-0 flex-col"
					: "hidden shrink-0 lg:block lg:w-[24rem] xl:w-[28.5rem]",
			)}
		>
			<Skeleton
				data-collections={collections}
				className={isModal
					? "w-full min-h-0 rounded-2xl data-[loaded=true]:overflow-auto"
					: "w-full data-[collections=true]:lg:min-h-screen rounded-2xl"}
				isLoaded={ready}
				classNames={filterPanelContent(isModal, ready, collections)}
			>
				{children}
				{isModal && links}
			</Skeleton>
			{!isModal && links}
		</aside>
	);
}

export default function CollectionsList({
	data,
	facetDistribution,
	handleCheckboxChange,
	selectedCollections,
	hierarchy,
	range,
	handleRangeChange,
	handleInstitutionSelect,
	handleCountrySelect,
	handleTopicsChange,
	isModal = false,
	queryParams,
}: {
	data: CollectionsGetResponse | undefined;
	facetDistribution: FacetDistribution | undefined;
	handleCheckboxChange: (key: string) => void;
	handleCountrySelect: (country: string) => void;
	selectedCollections: string[];
	isModal?: boolean;
	range: string;
	handleRangeChange: (start: string | null, end: string | null) => void;
	handleInstitutionSelect: (institution: string) => void;
	handleTopicsChange: (topics: string[]) => void;
	hierarchy: Collection[];
	queryParams: inferParserType<typeof searchParamsLoader>;
}) {
	const isCollectionsEnabled = useLibraryFeature("collections");
	const topics = useTopicFilter();
	const sources = useOfferedSources();
	const slot = treeSlot(isCollectionsEnabled, Boolean(sources?.length), topics);
	// Sources decide which tree to show. The Most cited read decides whether its card appears.
	const citedSettled = useMostCitedSettled(isModal);
	const ready = !!data && !!facetDistribution && !!sources && citedSettled;
	return (
		<FiltersPanel isModal={isModal} ready={ready} collections={isCollectionsEnabled}>
			<FeaturedInstitution chosen={queryParams.institution} onSelect={handleInstitutionSelect} isModal={isModal} />
			<FilterCard
				facetDistribution={facetDistribution}
				range={range}
				onRangeChange={handleRangeChange}
				queryParams={queryParams}
				handleCountrySelect={handleCountrySelect}
				handleInstitutionSelect={handleInstitutionSelect}
				handleTopicsChange={handleTopicsChange}
				slot={slot}
				sources={sources ?? []}
			/>
			<SlotTree
				slot={slot}
				sources={sources ?? []}
				data={data}
				facetDistribution={facetDistribution}
				handleCheckboxChange={handleCheckboxChange}
				handleCountrySelect={handleCountrySelect}
				handleTopicsChange={handleTopicsChange}
				selectedCollections={selectedCollections}
				hierarchy={hierarchy}
				queryParams={queryParams}
			/>
			<SidebarCards
				facetDistribution={facetDistribution}
				range={range}
				onRangeChange={handleRangeChange}
				queryParams={queryParams}
				inExplore={isModal}
			/>
		</FiltersPanel>
	);
}
