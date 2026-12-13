import { isIndexOnly } from "@/lib/search-index/index-only";
import { readIndexedItem } from "@/lib/search-index/index-only-read";
import { readPublicItem } from "@/lib/search-index/projection";
import { isCanonicalRecordKey } from "@opendeved/evidence-library-core";
import { getPublicItemCard } from "@/lib/public-item-card";
import { getDatabaseForConfig } from "@/db";
import type { Database } from "@/db/database-schema";
import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { Collection } from "../../collections/types";
import { getCachedCollections, getCachedItemPage } from "../../cache";
import { getLibraryConfig } from "@/config/library-config/server";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import type { Item } from "../types";

/** Index-only libraries have one public document. Database reads select what the caller needs. */
export async function getItemRaw<T>(
	key: string, config: LibraryServerConfig,
	read: (database: Database, key: string, config: LibraryServerConfig) => Promise<T>,
) {
	if (isIndexOnly(config)) return { item: await readIndexedItem(key, config) };
	return { item: await read(await getDatabaseForConfig(config), key, config) };
}

export async function getItem(key: string) {
	const libraryConfig = await getLibraryConfig();
	const [rawResult, collections] = await Promise.all([
		getItemRaw(key, libraryConfig, readPublicItem),
		getCachedCollections(libraryConfig),
	]);

	if (!rawResult.item) {
		return rawResult;
	}

	// Index-only documents carry an empty page list for search. As before, only the raw card keeps it.
	if (rawResult.item.fullTextPDFs) delete rawResult.item.fullTextPDFs;
	return {
		item: withCollectionsData(rawResult.item, collections),
	};
}

/** Adds the data of the collections a record sits in, as its page shows them. */
export function withCollectionsData(result: Item, collections: Collection[] | undefined) {
	if (collections) {
		result.collectionsData = result.collectionsAncestry
			?.map((collection) => {
				const collectionData = collections.find(
					(c: Collection) => c.key === collection,
				);
				return collectionData;
			})
			.filter(
				(collectionData) => collectionData !== undefined,
			) as Collection[];
	}
	return result;
}

export async function GET(
	request: NextRequest,
	props: { params: Promise<{ key: string }> },
) {
	const { key } = await props.params;
	if (!isCanonicalRecordKey(key)) {
		return NextResponse.json({ error: "Invalid item key" }, { status: 400 });
	}
	try {
		const { searchParams } = new URL(request.url);
		let result;
		const view = searchParams.get("view");
		if (view === "page") {
			// What the record's page draws, for a page that has to read its record again.
			result = await getCachedItemPage(key);
		} else if (view === "card") {
			result = await getItemRaw(key, await getLibraryConfig(), getPublicItemCard);
		} else {
			result = await getItem(key);
		}
		return NextResponse.json(result, {
			status: result.item ? 200 : 404,
			headers: { "Cache-Control": "no-store" },
		});
	} catch (error) {
		console.error("Public item read failed", { key, error });
		return NextResponse.json({ error: "Unable to load publication" }, {
			status: 503, headers: { "Cache-Control": "no-store" },
		});
	}
}
