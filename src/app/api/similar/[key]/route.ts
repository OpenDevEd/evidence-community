import { getDatabaseForConfig } from "@/db";
import { publicKeys } from "@/lib/public-item-visibility";
import { getCachedItemSmall } from "@/app/api/cache";
import { PLATFORM_SEARCH_EMBEDDER } from "@/config/library-config/catalogs";
import { EXCLUDED_ITEM_TYPES } from "@/constants/items";
import { getMeilisearchForConfig } from "@/lib/meilisearch";
import { getElasticsearchEngine, readerEngineName } from "@/lib/search-engines";
import { PUBLIC_READ_CACHE_CONTROL } from "@/lib/http-cache";
import { MeilisearchApiError, type Index } from "meilisearch";
import { NextRequest, NextResponse } from "next/server";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { getLibraryConfig } from "@/config/library-config/server";
import { isLibraryFeatureEnabled } from "@/config/library-config/features";
import type { Item } from "@/app/api/item/types";
import { LIST_ITEM_FIELDS, publicRecordFilters, toLightweightItem } from "@/lib/search";
import { publicTagRules } from "@/lib/tags";
import { isEmbedderUnavailable } from "@/lib/search-index/embedder-settings";
import { getRuntimeSearchAttributes } from "@/config/library-config/search";
import { fieldNotEquals, SearchMeaningUnavailableError, type SearchEngine } from "@/lib/search-engine";

/** How far meaning ranks similar records in Elasticsearch, against words from the record's description. */
const SIMILAR_MEANING_RATIO = 0.7;
const SIMILAR_RECORDS = 6;

function canRecommendSimilarResources(config: LibraryServerConfig) {
	return Boolean(
		config.search.embedder &&
		isLibraryFeatureEnabled(config.features, "relatedResources"),
	);
}

function itemTitle(item: Item) {
	return item.title ? `entitled '${item.title}'` : "(Untitled)";
}

function itemAuthors(item: Item) {
	return item.fullNames?.length
		? `was authored by ${item.fullNames.join(", ")}`
		: "has unknown authors";
}

function itemInstitution(item: Item) {
	const institutionValue = item.institution || "";
	const institution = Array.isArray(institutionValue)
		? institutionValue.join(", ")
		: institutionValue;
	return institution?.length ? ` while at ${institution}` : "";
}

function itemDate(item: Item) {
	return item.date ? `It was published on ${item.date}` : "";
}

function itemCollections(item: Item) {
	return item.collections?.length
		? ` and is categorized under ${item.collections.join(", ")}`
		: "";
}

function itemUrl(item: Item) {
	return item.url ? `. The work can be accessed at ${item.url}` : "";
}

function itemAbstract(item: Item) {
	return item.abstractNote
		? `. The authors provide the following abstract: '${item.abstractNote}'`
		: "";
}

function similarResourcesDescription(item: Item) {
	return [
		`This ${item.itemType || "document"} ${itemTitle(item)} ${itemAuthors(item)}`,
		`${itemInstitution(item)}. ${itemDate(item)}`,
		itemCollections(item),
		itemUrl(item),
		itemAbstract(item),
	].join("");
}

export async function GET(
	request: NextRequest,
	props: { params: Promise<{ key: string }> },
) {
	const config = await getLibraryConfig();
	if (!canRecommendSimilarResources(config)) {
		return NextResponse.json(
			{ hits: [], totalHits: 0 },
			{
				headers: { "Cache-Control": PUBLIC_READ_CACHE_CONTROL },
			},
		);
	}

	const { key } = await props.params;
	const engine = await readerEngineName(config);
	let result;
	try {
		if (engine === "meilisearch") {
			// The stored vector only needs a key. Check visibility in PostgreSQL even if the index still has a hidden record.
			const visible = await publicKeys(config, await getDatabaseForConfig(config), [key]);
			if (visible.length) result = await searchSimilar((await getMeilisearchForConfig(config)).index, key, config);
		} else {
			const record = (await getCachedItemSmall(key))?.item;
			if (record) result = await searchSimilarByStoredMeaning(await getElasticsearchEngine(config), similarResourcesDescription(record), key, config);
		}
	} catch (error) {
		if (isEmbedderUnavailable(error) || error instanceof SearchMeaningUnavailableError) {
			return NextResponse.json(
				{ error: "Similar resources are not ready" },
				{ status: 503 },
			);
		}
		throw error;
	}

	if (!result) return NextResponse.json({ error: "Item not found" }, { status: 404 });

	// Similar records open the item page from this copy, so they carry the same fields as list results.
	const hits = (result.hits as Item[]).map((hit) => toLightweightItem(hit, publicTagRules(config)));
	return NextResponse.json({ ...result, hits }, {
		headers: { "Cache-Control": PUBLIC_READ_CACHE_CONTROL },
	});
}

/**
 * Records nearest this one's stored vector, which Meilisearch made when it indexed the record. The record's
 * description used to go out as a search, and Meilisearch asked the embedder for its vector on every view: 0.32 s at
 * the median on a community of 310,000 records, against 5 ms for the stored one (measured 2026-12-05). At the 0.7
 * meaning ratio that search used, all six records came from the meaning half, so its words decided nothing.
 */
async function searchSimilar(index: Index, key: string, config: LibraryServerConfig) {
	try {
		return await index.searchSimilarDocuments({
			id: key,
			embedder: PLATFORM_SEARCH_EMBEDDER,
			filter: [
				`itemType NOT IN ${JSON.stringify(EXCLUDED_ITEM_TYPES)}`,
				"deleted != 1",
				config.content.tags.hidden.length
					? `tags NOT IN ${JSON.stringify(config.content.tags.hidden)}`
					: null,
			].filter(Boolean) as string[],
			limit: SIMILAR_RECORDS,
			attributesToRetrieve: [...LIST_ITEM_FIELDS],
		});
	} catch (error) {
		// A record published a moment ago isn't in the index yet, so nothing is near it.
		if (error instanceof MeilisearchApiError && error.cause?.code === "not_found_similar_id") return { hits: [] };
		throw error;
	}
}

/**
 * Records nearest this one's stored vector, which the search worker made from it, mixed with records matching words
 * from its description (OpenDevEd/new-el#720). Elasticsearch needs no call to the embedder for it.
 */
async function searchSimilarByStoredMeaning(
	engine: SearchEngine,
	description: string,
	key: string,
	config: LibraryServerConfig,
) {
	const answer = await engine.search<Item>({
		text: description,
		fields: getRuntimeSearchAttributes("title_abstract_author_and_keywords", config.search),
		filters: [fieldNotEquals("key", key), ...publicRecordFilters(config.content.tags.hidden)],
		size: SIMILAR_RECORDS,
		returned: { only: [...LIST_ITEM_FIELDS] },
		exactTotal: false,
		semantic: { ratio: SIMILAR_MEANING_RATIO, like: key },
	});
	return { hits: answer.hits, totalHits: answer.total };
}
