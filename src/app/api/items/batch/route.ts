import { NextRequest, NextResponse } from "next/server";
import { LABEL_FIELDS, labelRecord, type LabelRecord, type ListItem } from "@/app/api/item/types";
import { LIST_ITEM_FIELDS, publicFields, searchKeys, toLightweightItem } from "@/lib/search";
import { PUBLIC_READ_CACHE_CONTROL } from "@/lib/http-cache";
import { getLibraryConfig } from "@/config/library-config/server";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { filterPublicAttachments } from "@/lib/attachment-visibility";
import { publicTagRules, type RecordVisibility, VISIBILITY_FIELDS, visibleSearchRecord } from "@/lib/tags";

type View = "label" | "card" | "full";
type BatchRow = LabelRecord & RecordVisibility;

function batchFields(view: View, config: LibraryServerConfig) {
	if (view === "full") return publicFields(config);
	return { only: view === "label" ? [...LABEL_FIELDS, ...VISIBILITY_FIELDS] : LIST_ITEM_FIELDS };
}

async function getPaginatedItems(
	keys: string[],
	page: number,
	perPage: number,
	view: View,
	libraryConfig: LibraryServerConfig,
): Promise<{ items: BatchRow[]; total: number }> {
	try {
		const { hits, total } = await searchKeys(libraryConfig, keys, { number: page, size: perPage }, {
			returned: batchFields(view, libraryConfig),
		});
		if (view === "label") return { items: hits, total };
		const rules = publicTagRules(libraryConfig);
		const items = hits.map((item) => view === "full"
			? { ...item, attachmentsData: filterPublicAttachments(item, rules) }
			: toLightweightItem(item, rules));
		return { items, total };
	} catch (error) {
		console.warn("Error fetching items from search:", error);
		return { items: [], total: 0 };
	}
}

export type ItemsBatchResponse<T = ListItem> = {
	items: T[];
	page: number;
	perPage: number;
	total: number;
	totalPages: number;
};

export async function POST(request: NextRequest) {
	const body = await request.json();
	const keys = body.keys;
	const page = body.page || 1;
	const perPage = body.perPage || 20;
	const view = body.includeHeavyFields === true ? "full" : body.view === "label" ? "label" : "card";
	const libraryConfig = await getLibraryConfig();

	const { items, total } = Array.isArray(keys) && keys.length
		? await getPaginatedItems(keys, page, perPage, view, libraryConfig)
		: { items: [], total: 0 };
	const visible = items.filter((item) => visibleSearchRecord(item, libraryConfig.content.tags.hidden));
	const totalPages = total ? Math.ceil(total / perPage) : 0;
	return NextResponse.json<ItemsBatchResponse<ListItem | LabelRecord>>(
		{
			items: view === "label" ? visible.map(labelRecord) : visible,
			page,
			perPage,
			total,
			totalPages,
		},
		{
			headers: {
				"Cache-Control": PUBLIC_READ_CACHE_CONTROL,
			},
		}
	);
}
