import { hash } from "node:crypto";
import { LRUCache } from "lru-cache";
import { readCitationRecordsByKeys } from "@/lib/library-export-records";
import { getLibraryConfig } from "@/config/library-config/server";
import { itemToCitationData } from "@/lib/citation-data";
import { formatCitations } from "@/lib/citation-formatter";
import { isIndexOnly } from "@/lib/search-index/index-only";
import { readIndexedItem } from "@/lib/search-index/index-only-read";
import { buildSiteUrl } from "@/lib/site-url";
import { atPublicVersion } from "@/lib/stale-while-revalidate";
import type { CitationData, CitationResponse, Citations } from "@/lib/citation-formats";

type CitationInput = { data: CitationData; locale: string; libraryUrl?: string };

// Leave the page cache to records and sitemaps. Count the encoded formats and
// their keys here, including the abstract when BibTeX carries one.
function citationCache() {
	return new LRUCache<string, Citations, CitationInput>({
		maxSize: 4 * 1024 * 1024,
		// Eviction can discard the cache entry while its reader still needs the result.
		ignoreFetchAbort: true,
		sizeCalculation: (citations, key) => Buffer.byteLength(JSON.stringify(citations)) + key.length,
		fetchMethod: (_key, _previous, { context }) => formatCitations(context.data, context.locale, context.libraryUrl),
	});
}

export async function getCitationsForItemKey(key: string, locale: string): Promise<CitationResponse> {
	const config = await getLibraryConfig();
	if (!config.citations.enabled) return { citations: null, record: null };
	// Read only public bibliographic fields, without full text, collections or related records.
	const item = isIndexOnly(config)
		? await readIndexedItem(key, config)
		: (await readCitationRecordsByKeys(config, [key]))[0];
	const data = item && itemToCitationData(item);
	if (!data) return { citations: null, record: null };
	// Recheck visibility on every read. Only identical inputs can share a render.
	const libraryUrl = config.citations.showUrl ? buildSiteUrl(`/lib/${key}`, config.identity.baseUrl) : undefined;
	const input = { data, locale, libraryUrl };
	const cache = atPublicVersion("citation-formats", config.revision, citationCache);
	const citations = await cache.forceFetch(hash("sha256", JSON.stringify(input)), { context: input });
	return { citations, record: data };
}
