// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SWRConfig } from "swr";
import { formatCitation } from "@/lib/citation-formatter";
import { loadCitationStyles } from "@/lib/citation-styles";
import type { FormattedCitation } from "@/lib/citation-formats";
import type { Item } from "@/app/api/item/types";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { minimalLibraryConfig } from "../fixtures/library-config";

const { filters } = libraryConfigSchema.parse(minimalLibraryConfig);

const testState = vi.hoisted(() => ({
	citationsEnabled: true,
	citationsShowUrl: false,
	collectionsEnabled: false,
	topicsEnabled: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("nuqs", () => ({ useQueryState: () => [null, vi.fn()] }));
vi.mock("@/i18n/routing", () => ({
	Link: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("next-intl", () => ({
	useLocale: () => "en-GB",
	useFormatter: () => ({ dateTime: (value: Date) => value.toISOString() }),
	useTranslations: () => (key: string) => key,
}));

vi.mock("@/lib/citation-formatter", () => ({ formatCitation: vi.fn() }));

vi.mock("@/context/LibraryConfigProvider", () => ({
	useLibraryConfig: () => ({
		filters,
		topics: { enabled: testState.topicsEnabled },
		identity: { baseUrl: "https://library.example.org" },
		search: { scopes: ["title", "everywhere"], defaultScope: "everywhere" },
		localization: {
			locales: ["en-GB"],
			localePriority: ["en-GB"],
			defaultLocale: "en-GB",
		},
		citations: {
			enabled: testState.citationsEnabled,
			showUrl: testState.citationsShowUrl,
		},
	}),
	useLibraryFeature: (feature: string) =>
		feature === "collections" && testState.collectionsEnabled,
}));

import {
	ItemCitation,
	ItemCollections,
	ItemDetails,
	LoadingContext,
} from "@/components/features/newlib/ItemPage";
import { ItemHeaderYear } from "@/components/features/newlib/ItemHeader";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("public item empty sections", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.stubGlobal("scrollTo", vi.fn());
		vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
		Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
		localStorage.clear();
		vi.mocked(formatCitation).mockReset();
		testState.citationsEnabled = true;
		testState.citationsShowUrl = false;
		testState.collectionsEnabled = false;
		testState.topicsEnabled = true;
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	it("does not show a calendar icon when the record has no year", async () => {
		await act(async () => {
			root.render(<ItemHeaderYear year={null} />);
		});

		expect(container.querySelector("svg")).toBeNull();
		expect(container.textContent).toBe("");
	});

	it("shows the year and calendar together when a year exists", async () => {
		await act(async () => {
			root.render(<ItemHeaderYear year="2026" />);
		});

		expect(container.textContent).toBe("2026");
		expect(container.querySelectorAll("svg")).toHaveLength(1);
	});

	const item = { key: "REPORT01", title: "A report", itemType: "Report" } as Item;

	function showCitation(record = item) {
		return act(async () => {
			root.render(
				<SWRConfig value={{ provider: () => new Map() }}>
					<ItemCitation item={record} />
				</SWRConfig>,
			);
		});
	}

	it("never renders the citation row when citations are disabled", async () => {
		testState.citationsEnabled = false;
		await showCitation();
		expect(formatCitation).not.toHaveBeenCalled();
		expect(container.textContent).not.toContain("itemCitationTitle");
		expect(container.querySelector("[data-citation-state]")).toBeNull();
	});

	it("shows citation loading until the chosen style is ready", async () => {
		const result = Promise.withResolvers<FormattedCitation>();
		vi.mocked(formatCitation).mockReturnValue(result.promise);
		await showCitation();
		expect(container.textContent).toContain("itemCitationTitle");
		expect(container.querySelector('[data-citation-state="loading"]')).not.toBeNull();
		await act(async () => result.resolve({ text: "A useful citation.", html: null }));
		expect(container.textContent).toContain("A useful citation.");
		expect(container.querySelector('[data-citation-state="loading"]')).toBeNull();
		expect(formatCitation).toHaveBeenCalledTimes(1);
	});

	it("omits the citation when the item has no bibliographic record", async () => {
		await showCitation({ ...item, itemType: "Annotation" });
		expect(formatCitation).not.toHaveBeenCalled();
		expect(container.textContent).not.toContain("itemCitationTitle");
		expect(container.querySelector("[data-citation-state]")).toBeNull();
	});

	it("starts in the saved common style without also rendering APA", async () => {
		localStorage.setItem("citation-style", JSON.stringify("bibtex"));
		vi.mocked(formatCitation).mockResolvedValue({ text: "@misc{el_REPORT01}", html: null });
		await showCitation();
		expect(container.textContent).toContain("@misc{el_REPORT01}");
		expect(vi.mocked(formatCitation).mock.calls.map(([, , style]) => style.id)).toEqual(["bibtex"]);
	});

	it("retains citation text while a saved style changes and restores that style on remount", async () => {
		const nature = Promise.withResolvers<FormattedCitation>();
		vi.mocked(formatCitation).mockImplementation(async (_, __, style) =>
			style.id === "nature" ? nature.promise : { text: "The original citation.", html: null },
		);
		await showCitation();
		expect(container.textContent).toContain("The original citation.");

		// The style picker has loaded the catalog before Nature can be chosen.
		await loadCitationStyles();
		await act(async () => {
			localStorage.setItem("citation-style", JSON.stringify("nature"));
			window.dispatchEvent(
				new StorageEvent("storage", { key: "citation-style" }),
			);
		});
		expect(
			container.querySelector(
				'button[aria-label="citationStyle: Nature"]',
			),
		).not.toBeNull();
		expect(container.textContent).toContain("The original citation.");
		expect(
			container.querySelector('[role="status"]:not([aria-hidden="true"])'),
		).toBeNull();
		expect(
			container.querySelector<HTMLButtonElement>(
				'button[aria-label="copyCitation"]',
			)?.disabled,
		).toBe(true);

		await act(async () => nature.resolve({ text: "The Nature citation.", html: "<i>The Nature citation.</i>" }));
		expect(container.textContent).toContain("The Nature citation.");
		expect(container.textContent).not.toContain("The original citation.");
		expect(
			container.querySelector<HTMLButtonElement>(
				'button[aria-label="copyCitation"]',
			)?.disabled,
		).toBe(false);

		await act(async () => root.unmount());
		root = createRoot(container);
		await showCitation();
		expect(
			container.querySelector(
				'button[aria-label="citationStyle: Nature"]',
			),
		).not.toBeNull();
		expect(container.textContent).toContain("The Nature citation.");
	});

	it("does not load counts or show Collections when none can be displayed", async () => {
		testState.collectionsEnabled = true;
		const fetchCounts = vi.fn();
		vi.stubGlobal("fetch", fetchCounts);

		await act(async () => {
			root.render(
				<ItemCollections
					item={
						{
							collectionsData: [
								{
									key: "TOPLEVEL",
									name: "Top-level collection",
									title: "Topics",
									originalFacet: undefined,
								},
							],
						} as Item
					}
				/>,
			);
		});

		expect(container.textContent).not.toContain(
			"itemTopicsCollectionsTitle",
		);
		expect(fetchCounts).not.toHaveBeenCalled();
	});

	it("uses the default listing counts for a public child collection", async () => {
		testState.collectionsEnabled = true;
		const fetchCounts = vi.fn(async () => Response.json({ facetDistribution: {}, totals: {} }));
		vi.stubGlobal("fetch", fetchCounts);

		await act(async () => {
			root.render(
				<ItemCollections
					item={
						{
							collectionsData: [
								{
									key: "CHILD",
									name: "Public child",
									title: "Topics",
									originalFacet: "TOPLEVEL",
									ancestry: ["TOPLEVEL"],
								},
							],
						} as Item
					}
				/>,
			);
		});

		expect(container.querySelector("h3")?.textContent).toBe("itemTopicsCollectionsTitle");
		expect(container.textContent).toContain("Public child");
		expect(fetchCounts).toHaveBeenCalledExactlyOnceWith("/api/facets?scope=everywhere");
	});

	it("titles the section Collections in a library without topics", async () => {
		testState.collectionsEnabled = true;
		testState.topicsEnabled = false;
		vi.stubGlobal("fetch", vi.fn(async () => Response.json({ facetDistribution: {}, totals: {} })));

		await act(async () => {
			root.render(
				<ItemCollections
					item={{ collectionsData: [{ key: "CHILD", name: "Public child", title: "Projects", originalFacet: "TOPLEVEL", ancestry: ["TOPLEVEL"] }] } as Item}
				/>,
			);
		});

		expect(container.querySelector("h3")?.textContent).toBe("collections");
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		container.remove();
		localStorage.clear();
		Reflect.deleteProperty(document, "fonts");
		vi.unstubAllGlobals();
	});

	it("does not appear when the record has no publication details", async () => {
		await act(async () => {
			root.render(
				<LoadingContext.Provider value={{ loading: false }}>
					<ItemDetails
						item={
							{
								itemType: "Report",
								key: "REPORT01",
								title: "A report with no extra details",
								url: "https://library.example.org/lib/REPORT01",
							} as Item
						}
					/>
				</LoadingContext.Provider>,
			);
		});

		expect(container.textContent).not.toContain(
			"itemPublicationDetailsTitle",
		);
	});
});
