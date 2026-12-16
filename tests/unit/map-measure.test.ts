import { expect, it } from "vitest";

import { countryRows, differentMapCounts, modeOf, modesOf, offeredModes, scaleTop } from "@/components/pages/map-measure";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { loadSearchParams } from "@/lib/searchParams";
import { maximalLibraryConfig } from "../fixtures/library-config";

it("compares the map's filters with its initial scope and the tooltip's full scope separately", () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.search = { ...config.search, fullText: true, scopes: ["title", "documents"], defaultScope: "documents" };
	config.filters.tagFilters = [];
	const plain = loadSearchParams({});
	expect(differentMapCounts(plain, config)).toBe(false);
	expect(differentMapCounts(plain, config, "title")).toBe(true);
	expect(differentMapCounts({ ...plain, scope: "title" }, config)).toBe(true);
	expect(differentMapCounts({ ...plain, country: ["KE"] }, config)).toBe(true);
	config.filters.tagFilters = [
		{ id: "status", label: "Status", enabled: true, placement: "card", defaults: ["Reviewed"], options: [{ value: "Reviewed", prefix: false }] },
	];
	expect(differentMapCounts(plain, config)).toBe(true);
	expect(differentMapCounts({ ...plain, tags: ["status:*"] }, config)).toBe(false);
});

// Kenya 241 records in 57.5 million people, Monaco 16 in 38,341, China 9,010 in 1.41 billion; Anguilla has no population figure.
const FACET = { KE: 241, MC: 16, CN: 9010, AI: 5, ZZ: 3 };

it("ranks countries by records per million people, with countries of unknown population last", () => {
	const rows = countryRows(FACET, "people");
	expect(rows.map((row) => row.code)).toEqual(["MC", "CN", "KE", "AI"]);
	expect(rows[0].value).toBeCloseTo(417.3, 1);
	expect(rows[2].value).toBeCloseTo(4.19, 2);
	expect(rows[3]).toMatchObject({ code: "AI", count: 5, value: null });
});

it("ranks countries by their records when asked for totals, and leaves out codes the region filter doesn't know", () => {
	expect(countryRows(FACET, "records").map((row) => [row.code, row.value])).toEqual([["CN", 9010], ["KE", 241], ["MC", 16], ["AI", 5]]);
});

it("tops the per-person colour at the 95th percentile so one tiny state doesn't pale the rest, and totals at the busiest", () => {
	const values = Array.from({ length: 40 }, (_, k) => ({ value: 400 - k * 10 }));
	expect(scaleTop(values, "people")).toBe(380);
	expect(scaleTop(values, "records")).toBe(400);
	expect(scaleTop([{ value: null }], "people")).toBe(1);
});

it("offers a mode only where the library has values for it, the institutions' only with their filter shown, and falls back to Country Focus", () => {
	const every = { authorCountries: true, topics: true, institutions: true };
	expect(modesOf(offeredModes("facet", every))).toEqual(["focus", "authors", "institutions"]);
	expect(modesOf(offeredModes("hidden", every))).toEqual(["focus", "authors"]);
	// A Zotero group: institutions, but no authors' countries.
	const zotero = offeredModes("facet", { ...every, authorCountries: false });
	expect(modesOf(zotero)).toEqual(["focus", "institutions"]);
	expect(modeOf("authors", zotero)).toBe("focus");
	expect(modesOf(offeredModes("facet", { ...every, institutions: false }))).toEqual(["focus", "authors"]);
	expect(modeOf("institutions", offeredModes("facet", every))).toBe("institutions");
	expect(modeOf("institutions", offeredModes("hidden", every))).toBe("focus");
	expect(modeOf(undefined, offeredModes("facet", every))).toBe("focus");
});
