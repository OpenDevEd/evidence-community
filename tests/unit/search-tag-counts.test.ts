import { expect, it, vi } from "vitest";
import { getLibraryConfig } from "@/config/library-config/server";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { getPublicFacets } from "@/lib/search";
import type { SearchRequest } from "@/lib/search-engine";
import { maximalLibraryConfig } from "../fixtures/library-config";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife() {}, cacheTag() {} }));
vi.mock("@/config/library-config/server", () => ({ getLibraryConfig: vi.fn() }));
vi.mock("@/lib/search-engines", () => ({ getSearchEngine: async () => ({ search: counted }) }));

const counted = vi.fn(search);

function search({ facets, filters }: SearchRequest) {
	const reviewed = filters.some((filter) => "in" in filter && filter.field === "tags" && filter.in.includes("Reviewed"));
	const total = reviewed ? 2 : 5;
	const counts = { Reviewed: 2, Draft: total - 2, "Region: North": reviewed ? 1 : 4, Rural: total, Internal: 1 };
	return { total, facets: { ...(facets?.includes("tags") && { tags: counts }), ...(facets?.includes("itemType") && { itemType: { Report: total } }) } };
}

it("counts untouched tag filters together and shows the alternatives to a default tick", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.filters.sources.enabled = false;
	config.filters.tagFilters = [
		{ id: "status", label: "Status", enabled: true, placement: "card", defaults: ["Reviewed"], options: [{ value: "Reviewed", prefix: false }, { value: "Draft", prefix: false }] },
		{ id: "region", label: "Region", enabled: true, placement: "card", defaults: [], options: [{ value: "Region:", prefix: true }] },
		{ id: "setting", label: "Setting", enabled: true, placement: "picker", defaults: [], options: [{ value: "Rural", prefix: false }] },
	];
	vi.mocked(getLibraryConfig).mockResolvedValue(config);

	counted.mockClear();
	const { totals, facetDistribution } = await getPublicFacets({ tags: [] });
	expect(totals).toEqual({ "*": 2, "tagFilter:status": 5, "tagFilter:region": 2, "tagFilter:setting": 2 });
	expect(facetDistribution.itemType).toEqual({ Report: 2 });
	expect(facetDistribution["tagFilter:status"]).toEqual({ Reviewed: 2, Draft: 3 });
	expect(facetDistribution["tagFilter:region"]).toEqual({ "Region: North": 1 });
	expect(facetDistribution["tagFilter:setting"]).toEqual({ Rural: 2 });
	expect(facetDistribution).not.toHaveProperty("tags");
	expect(counted.mock.calls.filter(([request]) => request.facets?.includes("tags"))).toHaveLength(2);

	counted.mockClear();
	const all = await getPublicFacets({ tags: ["*"] });
	expect(all.totals).toEqual({ "*": 5, "tagFilter:status": 5, "tagFilter:region": 5, "tagFilter:setting": 5 });
	expect(all.facetDistribution["tagFilter:region"]).toEqual({ "Region: North": 4 });
	expect(counted).toHaveBeenCalledTimes(2);
	expect(counted.mock.calls.filter(([request]) => request.facets?.includes("tags"))).toHaveLength(1);
	expect(await getPublicFacets({})).toEqual(all);
});
