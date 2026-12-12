import { MeilisearchApiError } from "meilisearch";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	config: {
		content: { tags: { hidden: [] as string[], publish: [] as string[] } },
		sources: [],
		features: { relatedResources: true },
		search: {
			embedder: {
				source: "openAi",
				model: "text-embedding-3-small",
				apiKey: "embedding-key",
			} as Record<string, string> | null,
		},
	},
	item: {
		item: {
			key: "ABCDEFGH",
			title: "Mobile phones and literacy",
			itemType: "journalArticle",
			fullNames: ["Amina Okafor"],
		},
	} as { item: Record<string, unknown> } | null,
	search: vi.fn(),
	engineSearch: vi.fn(),
	engine: "meilisearch",
}));

vi.mock("server-only", () => ({}));
vi.mock("@/config/library-config/server", () => ({
	getLibraryConfig: vi.fn(async () => mocks.config),
}));
vi.mock("@/app/api/cache", () => ({
	getCachedItem: vi.fn(),
	getCachedItemSmall: vi.fn(async () => {
		if (mocks.engine === "meilisearch") throw new Error("Unexpected full record read");
		return mocks.item;
	}),
}));
vi.mock("@/db", () => ({ getDatabaseForConfig: vi.fn() }));
vi.mock("@/lib/public-item-visibility", () => ({ publicKeys: async (_config: unknown, _db: unknown, keys: string[]) => keys.filter(key => key === mocks.item?.item.key) }));
vi.mock("@/lib/search-engines", () => ({ readerEngineName: async () => mocks.engine, getElasticsearchEngine: async () => ({ search: mocks.engineSearch }) }));
vi.mock("@/lib/meilisearch", () => ({
	getMeilisearchForConfig: vi.fn(async () => ({
		index: { searchSimilarDocuments: mocks.search },
	})),
}));

import { GET } from "@/app/api/similar/[key]/route";
import { PLATFORM_SEARCH_EMBEDDER } from "@/config/library-config/catalogs";
import { SearchMeaningUnavailableError } from "@/lib/search-engine";

function meilisearchError(code: string) {
	return new MeilisearchApiError(new Response(null, { status: 400 }), {
		code,
		link: "https://www.meilisearch.com/docs/reference/errors/error_codes",
		message: `Meilisearch reported ${code}`,
		type: "invalid_request",
	});
}

function request(key = "ABCDEFGH") {
	return GET(
		new NextRequest(`https://library.example.org/api/similar/${key}`),
		{ params: Promise.resolve({ key }) },
	);
}

describe("Similar Resources route", () => {
	beforeEach(() => {
		mocks.search.mockReset();
		mocks.engineSearch.mockReset();
		mocks.engine = "meilisearch";
		mocks.config.features.relatedResources = true;
		mocks.config.search.embedder = {
			source: "openAi",
			model: "text-embedding-3-small",
			apiKey: "embedding-key",
		};
		mocks.item = {
			item: {
				key: "ABCDEFGH",
				title: "Mobile phones and literacy",
				itemType: "journalArticle",
				fullNames: ["Amina Okafor"],
			},
		};
	});

	it("asks Meilisearch for the records nearest this one's stored vector, never for a new embedding, and returns the hits", async () => {
		mocks.config.content.tags.hidden = ["_internal"];
		mocks.search.mockResolvedValue({
			hits: [{ key: "ZYXWVUTS", title: "Radio lessons" }],
			estimatedTotalHits: 1,
		});

		const response = await request();

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			hits: [{ key: "ZYXWVUTS" }],
		});
		const options = mocks.search.mock.calls[0]?.[0] as { id: string; embedder: string; filter: string[]; limit: number; q?: string };
		expect(options).toMatchObject({ id: "ABCDEFGH", embedder: PLATFORM_SEARCH_EMBEDDER, limit: 6 });
		// A text query is what makes Meilisearch call the embedder.
		expect(options.q).toBeUndefined();
		// Deleted records and records under a hidden tag stay out, as in every public list.
		expect(options.filter).toEqual(expect.arrayContaining(["deleted != 1", 'tags NOT IN ["_internal"]']));
		mocks.config.content.tags.hidden = [];
	});

	it("returns no records for one the index doesn't hold yet", async () => {
		mocks.search.mockRejectedValue(meilisearchError("not_found_similar_id"));

		const response = await request();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ hits: [] });
	});

	it("searches Elasticsearch near the record's stored vector, mixed with words from its description, leaving it out", async () => {
		mocks.engine = "elasticsearch";
		mocks.engineSearch.mockResolvedValue({ hits: [{ key: "ZYXWVUTS", title: "Radio lessons" }], total: 1 });

		const response = await request();

		expect(await response.json()).toMatchObject({ hits: [{ key: "ZYXWVUTS" }] });
		expect(mocks.search).not.toHaveBeenCalled();
		expect(mocks.engineSearch).toHaveBeenCalledWith(
			expect.objectContaining({
				size: 6,
				semantic: { ratio: 0.7, like: "ABCDEFGH" },
				filters: expect.arrayContaining([{ not: { field: "key", equals: "ABCDEFGH" } }]),
			}),
		);
	});

	it("answers 503 while the record has no vector in Elasticsearch", async () => {
		mocks.engine = "elasticsearch";
		mocks.engineSearch.mockRejectedValue(new SearchMeaningUnavailableError("ABCDEFGH"));

		expect((await request()).status).toBe(503);
	});

	it.each(["invalid_similar_embedder", "vector_embedding_error"])(
		"answers 503 when Meilisearch reports %s",
		async (code) => {
			mocks.search.mockRejectedValue(meilisearchError(code));

			const response = await request();

			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({
				error: "Similar resources are not ready",
			});
			expect(response.headers.get("Cache-Control")).toBeNull();
		},
	);

	it("rethrows other Meilisearch errors", async () => {
		mocks.search.mockRejectedValue(meilisearchError("index_not_found"));

		await expect(request()).rejects.toBeInstanceOf(MeilisearchApiError);
	});

	it("returns an empty result without searching when the library has no embedder", async () => {
		mocks.config.search.embedder = null;

		const response = await request();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ hits: [], totalHits: 0 });
		expect(mocks.search).not.toHaveBeenCalled();
	});

	it("returns an empty result without searching when related resources are off", async () => {
		mocks.config.features.relatedResources = false;

		const response = await request();

		expect(await response.json()).toEqual({ hits: [], totalHits: 0 });
		expect(mocks.search).not.toHaveBeenCalled();
	});

	it.each(["meilisearch", "elasticsearch"])("answers 404 for an unknown record on %s", async (engine) => {
		mocks.engine = engine;
		mocks.item = null;

		const response = await request("NOPE0000");

		expect(response.status).toBe(404);
		expect(mocks.engineSearch).not.toHaveBeenCalled();
		expect(mocks.search).not.toHaveBeenCalled();
	});
});
