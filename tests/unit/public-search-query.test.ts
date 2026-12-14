import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/config/library-config/server", () => ({
	getLibraryConfig: async () => config,
}));

import { libraryConfigSchema } from "@/config/library-config/schema";
import { projectPublicLibraryConfig } from "@/config/library-config/public";
import { readPublicQuery, readPublicRequest } from "@/lib/public-query";
import { facetParams, resolveSearchQuery, type SearchQueryConfig } from "@/lib/search-query";
import { loadSearchParams } from "@/lib/searchParams";
import {
	cloneLibraryConfig,
	maximalLibraryConfig,
	minimalLibraryConfig,
} from "../fixtures/library-config";

const config = projectPublicLibraryConfig(
	libraryConfigSchema.parse(cloneLibraryConfig(maximalLibraryConfig)),
);
const items = { paged: true, perPage: true, includeHeavyFields: true } as const;
const read = (query: string, options: Parameters<typeof readPublicQuery>[2] = items) =>
	readPublicQuery(new URLSearchParams(query), config, options);
const named = (query: string, options?: Parameters<typeof readPublicQuery>[2]) =>
	read(query, options).issues.map(({ parameter }) => parameter);

describe("the counts shared by a map and its filters", () => {
	it("shares the whole library with a plain listing, but keeps searches, countries and PDF-only results apart", () => {
		const library: SearchQueryConfig = {
			...config,
			search: { ...config.search, fullText: true, scopes: ["title", "authors", "documents"], defaultScope: "title" },
			filters: { ...config.filters, tagFilters: [] },
		};
		const whole = facetParams({}, library);
		const counts = (query: string) => facetParams(loadSearchParams(new URLSearchParams(query)), library);
		expect(counts("page=3&sort=mostCited&referrer=map")).toEqual(whole);
		expect(counts("scope=title&tags=*")).toEqual(whole);
		const api = readPublicQuery(new URLSearchParams("scope=authors"), library);
		expect(api.issues).toEqual([]);
		expect(facetParams(api.params, library)).toEqual(whole);
		expect(counts("search=tutors&scope=authors")).not.toEqual(counts("search=tutors&scope=title"));
		expect(counts("country=KE")).not.toEqual(whole);
		expect(counts("search=tutors")).not.toEqual(whole);
		expect(counts("scope=documents")).not.toEqual(whole);
	});

	it("keeps reader defaults out of the whole library even when the page has no filters in its address", () => {
		const library = libraryConfigSchema.parse(maximalLibraryConfig);
		library.filters.tagFilters = [
			{ id: "status", label: "Status", enabled: true, placement: "card", defaults: ["Reviewed"], options: [{ value: "Reviewed", prefix: false }] },
		];
		const whole = facetParams({}, library);
		expect(facetParams({ tags: ["*"] }, library)).toEqual(whole);
		expect(facetParams(loadSearchParams({}), library)).not.toEqual(whole);
	});
});

describe("a request to a public list endpoint", () => {
	it.each(["dateAddedDesc", "dateAddedAsc"])("keeps %s in a shared search link", (sort) => {
		const query = read(`sort=${sort}`);
		expect(query.issues).toEqual([]);
		expect(query.params.sort).toBe(sort);
	});

	it("refuses addition dates when the community has no publication history", () => {
		const indexOnly = { ...config, search: { ...config.search, indexOnly: true as const } };
		const query = readPublicQuery(new URLSearchParams("sort=dateAddedDesc"), indexOnly, items);
		expect(query.issues.map(issue => issue.parameter)).toEqual(["sort"]);
		expect(readPublicQuery(new URLSearchParams("sort=desc"), indexOnly, items).issues).toEqual([]);
	});

	it("takes a search with every option the library offers and the page size asked for", () => {
		const query = read(
			"search=%22tutor+copilot%22&scope=title&range=2024-2026&country=QA&type=JournalArticle,Preprint&sort=mostCited&page=3&perPage=100&includeHeavyFields=false",
		);
		expect(query.issues).toEqual([]);
		expect(query).toMatchObject({
			perPage: 100,
			includeHeavyFields: false,
			params: {
				search: '"tutor copilot"',
				scope: "title",
				range: "2024-2026",
				country: ["QA"],
				type: ["JournalArticle", "Preprint"],
				sort: "mostCited",
				page: 3,
			},
		});
	});

	it("names an option the endpoint does not have", () => {
		expect(named("search=tutoring&paperLikeOnly=true")).toEqual(["paperLikeOnly"]);
		// The facets endpoint has no page, order or page size.
		expect(named("search=tutoring&perPage=50&page=2&after=abc&sort=bogus", {})).toEqual([
			"perPage",
			"page",
			"after",
			"sort",
		]);
		// Where a reader came from stays on the page; the API has no use for it.
		expect(named("search=tutoring&referrer=%2Flib&message=hello")).toEqual([
			"referrer",
			"message",
		]);
	});

	it("names a sort or scope the library does not offer, and lists the ones it does", () => {
		const { issues } = read("sort=newest&scope=documents");
		expect(issues.map(({ parameter }) => parameter)).toEqual(["sort", "scope"]);
		expect(issues[0]?.message).toContain("mostCited");
		expect(issues[1]?.message).toContain("title");
	});

	it("names a country it does not know, and takes a code or a region", () => {
		expect(named("country=Qatar")).toEqual(["country"]);
		// Not a place, though every object has one.
		expect(named("country=constructor")).toEqual(["country"]);
		expect(named("country=QA,Asia")).toEqual([]);
	});

	it("names a page or page size that is not a whole number in range", () => {
		expect(named("page=0")).toEqual(["page"]);
		expect(named("page=two")).toEqual(["page"]);
		expect(named("page=1000000000000000000000")).toEqual(["page"]);
		// Page numbers reach the first 10,000 results, so the last numbered page depends on how many a page holds.
		expect(named("page=100&perPage=100")).toEqual([]);
		expect(named("page=101&perPage=100")).toEqual(["page"]);
		expect(named("page=500")).toEqual([]);
		expect(named("page=501")).toEqual(["page"]);
		// A page past them comes with the cursor of the page next to it.
		expect(named("page=501&after=abc")).toEqual([]);
		expect(named("page=7000&before=abc")).toEqual([]);
		expect(named("perPage=0")).toEqual(["perPage"]);
		expect(named("perPage=101")).toEqual(["perPage"]);
		expect(named("perPage=20.5")).toEqual(["perPage"]);
	});

	it("names a year range it cannot read", () => {
		expect(named("range=2020-2019")).toEqual(["range"]);
		expect(named("range=recent")).toEqual(["range"]);
		expect(named("range=2016")).toEqual([]);
	});

	it("names an option given twice, which would otherwise keep only the first", () => {
		expect(named("type=JournalArticle&type=Preprint")).toEqual(["type"]);
	});

	it("names a filter the library has switched off", () => {
		const off = { ...config, search: { ...config.search, country: false } };
		expect(
			readPublicQuery(new URLSearchParams("country=QA"), off, items).issues.map(
				({ parameter }) => parameter,
			),
		).toEqual(["country"]);
	});
});

describe("the sources filter", () => {
	const server = libraryConfigSchema.parse(cloneLibraryConfig(maximalLibraryConfig));
	const second = { ...server.sources[0]!, key: "zotero-second", groupId: "7743475" };

	it("is not offered by a library with one source, which it would not narrow", () => {
		expect(named("sources=zotero-maximal")).toEqual(["sources"]);
		expect(resolveSearchQuery({ sources: ["zotero-maximal"] }, server).params.sources).toEqual([]);
	});

	it("takes any of a library's sources once it has two", () => {
		const two = { ...server, sources: [...server.sources, second] };
		const resolved = resolveSearchQuery({ sources: ["zotero-maximal", "zotero-second"] }, two);
		expect(resolved.issues).toEqual([]);
		expect(resolved.params.sources).toEqual(["zotero-maximal", "zotero-second"]);
		expect(projectPublicLibraryConfig(two).filters.sources.enabled).toBe(true);
	});
});

describe("the answer to a request an endpoint cannot honour", () => {
	it("is a 400 that lists every problem and is never cached", async () => {
		const answer = await readPublicRequest(
			new Request("https://library.example.org/api/items?sort=newest&paperLikeOnly=true"),
			items,
		);
		if (!(answer instanceof Response)) throw new Error("The request was accepted");
		expect(answer.status).toBe(400);
		expect(answer.headers.get("cache-control")).toBe("no-store");
		const body = await answer.json();
		expect(body.error).toBe("Unknown parameter: paperLikeOnly.");
		expect(body.issues.map((issue: { parameter: string }) => issue.parameter)).toEqual([
			"paperLikeOnly",
			"sort",
		]);
	});

	it("is the search itself when the request is sound", async () => {
		const answer = await readPublicRequest(
			new Request("https://library.example.org/api/items?search=tutoring&perPage=50"),
			items,
		);
		expect(answer).toMatchObject({ perPage: 50, params: { search: "tutoring" } });
	});
});

describe("a page address", () => {
	it("is put right without an error, so an old or mistyped link still opens", () => {
		const { params } = resolveSearchQuery(
			loadSearchParams(
				new URLSearchParams("search=tutoring&sort=newest&scope=documents&country=Qatar,QA&range=recent"),
			),
			config,
		);
		expect(params).toMatchObject({
			search: "tutoring",
			sort: "relevance",
			scope: "title_abstract_author_and_keywords",
			country: ["QA"],
			range: "",
		});
	});

	it("opens on the first page when the page number is beyond any result", () => {
		const page = (query: string, perPage?: number) =>
			resolveSearchQuery(
				loadSearchParams(new URLSearchParams(query)),
				config,
				perPage,
			).params.page;
		expect(page("page=1000000000000000000000")).toBe(1);
		// A listing holds 20 a page, so its last numbered page is 500: the same one the API accepts.
		expect(page("page=500")).toBe(500);
		expect(page("page=501")).toBe(1);
		expect(named("page=501")).toEqual(["page"]);
		// A smaller page has more numbered pages.
		expect(page("page=10000", 1)).toBe(10000);
		expect(page("page=10001", 1)).toBe(1);
	});

	it("keeps a cursor only on the page past the numbered ones it places", () => {
		const params = (query: string) => resolveSearchQuery(loadSearchParams(new URLSearchParams(query)), config).params;
		expect(params("page=523&after=abc")).toMatchObject({ page: 523, after: "abc", before: "" });
		expect(params("page=522&before=abc")).toMatchObject({ page: 522, after: "", before: "abc" });
		// A filter that sends the reader back to page 1 leaves the cursor behind.
		expect(params("page=1&after=abc")).toMatchObject({ page: 1, after: "", before: "" });
	});
});

describe("how far page numbers reach", () => {
	const meilisearch = libraryConfigSchema.parse(cloneLibraryConfig(minimalLibraryConfig));
	const switching = libraryConfigSchema.parse({
		...cloneLibraryConfig(minimalLibraryConfig),
		services: {
			...minimalLibraryConfig.services,
			search: {
				...minimalLibraryConfig.services.search,
				elasticsearch: { host: "https://search.example.org", key: "search-key", index: "library" },
			},
		},
	});
	const opened = (query: string, on: Parameters<typeof resolveSearchQuery>[1]) =>
		resolveSearchQuery(loadSearchParams(new URLSearchParams(query)), on).params.page;

	it("is every result in a library on Meilisearch, on the server and in the browser", () => {
		expect(opened("page=600", meilisearch)).toBe(600);
		expect(opened("page=600", projectPublicLibraryConfig(meilisearch))).toBe(600);
		expect(readPublicQuery(new URLSearchParams("page=600"), meilisearch, items).issues).toEqual([]);
	});

	it("is the first 10,000 results in a library on Elasticsearch, whose offsets stop there", () => {
		expect(opened("page=600", config)).toBe(1);
	});

	it("is the first 10,000 results while a library has both engines, as readers can be on either", () => {
		expect(opened("page=600", switching)).toBe(1);
		expect(opened("page=600", projectPublicLibraryConfig(switching))).toBe(1);
	});
});
