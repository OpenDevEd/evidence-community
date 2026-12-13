import type { estypes } from "@elastic/elasticsearch";
import { MeilisearchApiError } from "meilisearch";

import type { LibraryServerConfig, SearchEngineName } from "@/config/library-config/schema";
import { createEmbedder, embedderBatchTexts, embedderParallelRequests } from "@/lib/embedder";
import { RevisionAwareMeilisearchFactory, type MeilisearchService } from "@/lib/meilisearch-factory";

import { elasticsearchEmbeddings } from "./elasticsearch-embeddings";
import { EMBEDDER_TASK_TIMEOUT_MS } from "./embedder-settings";
import { applySearchIndexEmbedder, meilisearchWriter } from "./meilisearch-writer";
import { throwIfAborted, type SearchIndexWriter } from "./writer";

const DEFAULT_TASK_TIMEOUT_MS = 5 * 60 * 1_000;

/** What the search worker sets up in one engine for a library (OpenDevEd/new-el#722). */
type SearchWriterSetup = {
	writer: SearchIndexWriter;
	/**
	 * Sets up what this engine needs after its index exists and before records are written: Meilisearch's embedder.
	 * A failed embedder doesn't stop record indexing; it comes back as `embedderError`, with whether the index already
	 * holds records that a rebuild through the broken embedder would lose.
	 */
	prepare(signal: AbortSignal): Promise<{ embedderError: string | null; indexHasRecords: boolean }>;
	/** How long a rebuild task may wait: every record task also embeds while an embedder is set. */
	rebuildTaskTimeoutMs: number;
	/** Whether this engine holds an index of the library with records readers can search. */
	hasRecords(signal: AbortSignal): Promise<boolean>;
	/** Whether this engine holds anything of the library's to delete: in Elasticsearch, any of its indexes, a killed rebuild's too. */
	holdsIndex(signal: AbortSignal): Promise<boolean>;
	/**
	 * Embeds records written without a vector while the embedder failed; returns how many. Elasticsearch only: Meilisearch
	 * embeds by itself.
	 */
	embedMissing(signal: AbortSignal, beforePage: () => Promise<void>): Promise<number>;
	/** The embedder's failure since the last records it embedded, in Elasticsearch; Meilisearch's comes from `prepare`. */
	embedderError(): string | null;
};

type Config = Pick<LibraryServerConfig, "revision" | "services" | "updatedAt" | "search">;

function connection(config: Config, engine: SearchEngineName) {
	const configured = config.services.search[engine];
	if (!configured) throw new Error(`This library has no ${engine} connection.`);
	return { configuration: configured, revision: config.revision, updatedAt: config.updatedAt };
}

/** Deep result pages are fast only on Meilisearch's legacy search path, which a stored flag can override. */
async function warnWithoutLegacySearch(service: MeilisearchService) {
	const features = await service.client.getExperimentalFeatures();
	if ((features as { legacySearch?: boolean | null }).legacySearch !== true) {
		console.warn(
			"Search index: Meilisearch's legacy search path is off, so deep result pages will be slow. Set MEILI_EXPERIMENTAL_LEGACY_SEARCH=true and check GET /experimental-features.",
		);
	}
}

/** Applies the library's embedder, logging its progress; the worker reads as idle meanwhile. */
async function applyEmbedder(service: MeilisearchService, config: Config, signal: AbortSignal) {
	let lastLine = "";
	await applySearchIndexEmbedder(service, config.search.embedder, {
		onProgress: async (progress) => {
			const line = `${progress.stage} task ${progress.taskUid ?? "?"}${progress.batchProgress === null ? "" : ` ${progress.batchProgress}%`}`;
			if (line === lastLine) return;
			lastLine = line;
			console.log(`Search index embedder: ${line}`);
		},
		signal,
	});
	console.log(config.search.embedder ? "Search index embedder: ready" : "Search index embedder: removed");
}

/**
 * A failed embedder doesn't stop record indexing: the next worker start retries it, and Similar Resources stays
 * unavailable until then. A stop of the worker still stops it.
 */
async function embedderFailure(service: MeilisearchService, error: unknown, signal: AbortSignal) {
	throwIfAborted(signal);
	const embedderError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
	console.error(`Search index embedder failed: ${embedderError}`);
	return { embedderError, indexHasRecords: (await service.index.getStats()).numberOfDocuments > 0 };
}

async function meilisearchSetup(config: Config): Promise<SearchWriterSetup> {
	const service = await new RevisionAwareMeilisearchFactory().get(connection(config, "meilisearch"));
	const hasRecords = async () => {
		try {
			return (await service.index.getStats()).numberOfDocuments > 0;
		} catch (error) {
			if (error instanceof MeilisearchApiError && error.cause?.code === "index_not_found") return false;
			throw error;
		}
	};
	return {
		writer: meilisearchWriter(service, { taskTimeoutMs: DEFAULT_TASK_TIMEOUT_MS }),
		async prepare(signal) {
			await warnWithoutLegacySearch(service);
			return applyEmbedder(service, config, signal).then(
				() => ({ embedderError: null, indexHasRecords: false }),
				(error: unknown) => embedderFailure(service, error, signal),
			);
		},
		rebuildTaskTimeoutMs: config.search.embedder ? EMBEDDER_TASK_TIMEOUT_MS : DEFAULT_TASK_TIMEOUT_MS,
		hasRecords,
		// An empty Meilisearch index left behind costs nothing.
		holdsIndex: hasRecords,
		embedMissing: async () => 0,
		embedderError: () => null,
	};
}

// A Meilisearch-only library never needs the Elasticsearch client or its transport.
async function elasticsearchService(config: Config) {
	const { RevisionAwareSearchFactory } = await import("@/lib/elasticsearch-factory");
	return new RevisionAwareSearchFactory().get(connection(config, "elasticsearch"));
}

async function elasticsearchSetup(config: Config): Promise<SearchWriterSetup> {
	const [service, { elasticsearchWriter }, { errors: ElasticsearchErrors }] = await Promise.all([
		elasticsearchService(config),
		import("./elasticsearch-writer"),
		import("@elastic/elasticsearch"),
	]);
	const embedder = createEmbedder(config.search.embedder, {
		parallelRequests: embedderParallelRequests(process.env.SEARCH_EMBEDDER_PARALLEL_REQUESTS),
		batchTexts: embedderBatchTexts(process.env.SEARCH_EMBEDDER_BATCH_TEXTS),
	});
	const embeddings = embedder ? elasticsearchEmbeddings(service, embedder) : null;
	return {
		writer: elasticsearchWriter(service, embeddings),
		prepare: async () => ({ embedderError: null, indexHasRecords: false }),
		rebuildTaskTimeoutMs: DEFAULT_TASK_TIMEOUT_MS,
		async hasRecords(signal) {
			try {
				return (await service.client.count({ index: service.alias }, { signal })).count > 0;
			} catch (error) {
				if (error instanceof ElasticsearchErrors.ResponseError && error.statusCode === 404) return false;
				throw error;
			}
		},
		// A rebuild killed before it moved the alias leaves an index readers can't see, with records a count can't see
		// either until it is refreshed; only its name finds it.
		async holdsIndex(signal) {
			return (await service.client.indices.resolveIndex({ name: `${service.alias}_*` }, { signal })).indices.length > 0;
		},
		embedMissing: async (signal, beforePage) => (embeddings ? embeddings.embedMissing(signal, beforePage) : 0),
		embedderError: () => embeddings?.lastError() ?? null,
	};
}

/**
 * Whether one of the library's indexes says it holds the only copy of the records, so that a rebuild or a switch to
 * another engine would empty the library. That includes an index a load is still filling, which no alias reaches yet.
 */
export async function indexHoldsTheRecords(config: Config, signal: AbortSignal) {
	if (!config.services.search.elasticsearch) return false;
	const { alias, client } = await elasticsearchService(config);
	const read = client.indices.getMapping({ index: `${alias}_*` }, { signal });
	// A library on another engine keeps going without an answer: its Elasticsearch may not be ready for it yet.
	const indexes = config.services.search.engine === "elasticsearch" ? await read : await read.catch((): estypes.IndicesGetMappingResponse => {
		throwIfAborted(signal);
		return {};
	});
	return Object.values(indexes).some((index) => index?.mappings?._meta?.indexOnly === true);
}

/** The writer for one of the library's engines, with what that engine sets up before it is written to. */
export function openSearchWriter(config: Config, engine: SearchEngineName) {
	return engine === "meilisearch" ? meilisearchSetup(config) : elasticsearchSetup(config);
}
