// @vitest-environment jsdom

import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { projectPublicLibraryConfig } from "@/config/library-config/public";
import { FiltersProvider, useFiltersContext } from "@/context/FiltersProvider";
import { cloneLibraryConfig, maximalLibraryConfig } from "../fixtures/library-config";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/i18n/routing", () => ({ usePathname: () => pathname }));
vi.mock("@/context/LibraryConfigProvider", () => ({ useLibraryConfig: () => config }));

const config = projectPublicLibraryConfig(libraryConfigSchema.parse(cloneLibraryConfig(maximalLibraryConfig)));
const sections = config.collections;
config.filters.sources.enabled = true;
config.features.navbarSearch = true;
let pathname: string;
let touch: boolean;
let root: Root;
let host: HTMLDivElement;
const fetchFilters = vi.fn(async (_url: string) => Response.json({
	collections: [], sources: [], facetDistribution: { year: { "2024": 42 } }, totals: { "*": 42 },
}));

beforeEach(() => {
	config.collections = sections;
	touch = false;
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: touch && query === "(any-pointer: coarse)",
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}));
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("fetch", fetchFilters);
	host = document.createElement("div");
	root = createRoot(host);
	fetchFilters.mockClear();
});

afterEach(async () => {
	await act(async () => root.unmount());
	vi.unstubAllGlobals();
});

function Filters() {
	const { prepareExplore, exploreRequested, facetTotals, collectionsData } = useFiltersContext();
	return <button onClick={prepareExplore} data-requested={exploreRequested} data-folders={collectionsData?.collections.length}>{facetTotals?.["*"]}</button>;
}

async function visit(page: string, address = "") {
	pathname = page;
	await act(async () => root.render(
		<SWRConfig value={{ provider: () => new Map() }}>
			<NuqsTestingAdapter searchParams={address}>
				<FiltersProvider><Filters /></FiltersProvider>
			</NuqsTestingAdapter>
		</SWRConfig>,
	));
}

const requests = () => fetchFilters.mock.calls.map(([url]) => url.split("?")[0]).sort();

it("keeps the empty tree for old filter links without fetching a catalog", async () => {
	config.collections = [];
	await visit("/lib", "?collections=ONECHILD");
	expect(requests()).toEqual(["/api/facets", "/api/sources"]);
	expect(host.querySelector("button")!.dataset.folders).toBe("0");
});

it("waits for Explore on a record and reuses the counts on a second interaction", async () => {
	await visit("/lib/ABCDEFGH");
	expect(requests()).toEqual([]);
	const button = host.querySelector("button")!;
	await act(async () => button.click());
	expect(requests()).toEqual(["/api/collections", "/api/facets", "/api/sources"]);
	expect(button.textContent).toBe("42");
	await act(async () => button.click());
	expect(fetchFilters).toHaveBeenCalledTimes(3);
});

it("loads the names for active navbar chips before Explore opens", async () => {
	await visit("/lib/ABCDEFGH", "?sources=first&collections=TOPLEVEL,CHILDFLD");
	expect(requests()).toEqual(["/api/collections", "/api/sources"]);
});

it("prepares filters before the first tap on a record", async () => {
	touch = true;
	await visit("/lib/ABCDEFGH");
	expect(requests()).toEqual(["/api/collections", "/api/facets", "/api/sources"]);
});

it("leaves the collection note to the list even when a record carries the filter", async () => {
	await visit("/lib/ABCDEFGH", "?collections=ONECHILD");
	expect(requests()).toEqual(["/api/collections"]);
});

it("reads active chip names on a phone profile without requesting the Explore panel", async () => {
	touch = true;
	await visit("/profile/reader", "?collections=ONECHILD&sources=first");
	expect(requests()).toEqual(["/api/collections", "/api/sources"]);
});

it("does not open a late Explore panel after navigating to the next record", async () => {
	await visit("/lib/ABCDEFGH");
	const button = host.querySelector("button")!;
	await act(async () => button.click());
	expect(button.dataset.requested).toBe("true");
	await visit("/lib/BCDEFGHI");
	expect(host.querySelector("button")).toBe(button);
	expect(button.dataset.requested).toBe("false");
});

it.each(["/lib/", "/map", "/evidence"])("loads all the filters immediately on %s", async (page) => {
	await visit(page);
	expect(requests()).toEqual(["/api/collections", "/api/facets", "/api/sources"]);
	expect(host.textContent).toBe("42");
});

it("keeps public filters off admin pages even when the address includes filters", async () => {
	await visit("/admin", "?sources=first&collections=TOPLEVEL");
	expect(requests()).toEqual([]);
});
