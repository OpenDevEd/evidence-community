import "server-only";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { getSearchForConfig } from "@/lib/elasticsearch";
import { createEmbedder } from "@/lib/embedder";
import { getMeilisearchForConfig } from "@/lib/meilisearch";
import type { SearchEngine } from "@/lib/search-engine";
import { isIndexOnly } from "@/lib/search-index/index-only";

import { elasticsearchEngine } from "./elasticsearch";
import { readLiveSearchEngine } from "./live-engine";
import { meilisearchEngine } from "./meilisearch";

/** One Meilisearch engine per client, so what it keeps between searches lasts as long as its client. */
const engines = new WeakMap<object, SearchEngine>();

function engineFor<S extends object>(service: S, create: (service: S) => SearchEngine) {
	let engine = engines.get(service);
	if (!engine) {
		engine = create(service);
		engines.set(service, engine);
	}
	return engine;
}

type ReaderConfig = Pick<LibraryServerConfig, "revision" | "search" | "services" | "updatedAt">;

/**
 * The engine a library's readers search (OpenDevEd/new-el#722): the one whose index holds every record. While a switch
 * builds the configured engine's index, readers keep the old engine; before the first build, and when the old engine
 * has no connection left, they search the configured one.
 */
export async function readerEngineName(config: ReaderConfig) {
	// An index-only library's database holds no record of which engine is built.
	const live = isIndexOnly(config) ? null : await readLiveSearchEngine(config);
	return live && config.services.search[live] ? live : config.services.search.engine;
}

export async function getElasticsearchEngine(config: ReaderConfig): Promise<SearchEngine> {
	// Elasticsearch's engine keeps nothing between searches; made for each one, it has the configuration's embedder.
	return elasticsearchEngine(await getSearchForConfig(config), createEmbedder(config.search.embedder));
}

export async function getSearchEngine(config: ReaderConfig): Promise<SearchEngine> {
	return (await readerEngineName(config)) === "meilisearch"
		? engineFor(await getMeilisearchForConfig(config), meilisearchEngine)
		: getElasticsearchEngine(config);
}
