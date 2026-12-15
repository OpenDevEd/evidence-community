import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { recordRead } from "@/db/record-queries";
import { itemSourceLink, sourceConnection } from "@/db/schema/source";
import { itemCitationMetric } from "@/db/schema/tables/itemCitationMetric";
import { chunkValues } from "@/lib/chunk-values";
import { isOpenAlexWorkProvider, OPENALEX_WORK_PROVIDERS } from "@/lib/source-providers";

type Reader = Pick<Database | DatabaseTransaction, "select">;

const listed = sql<boolean>`NOT ${itemSourceLink.remoteDeleted} AND ${sourceConnection.status} <> 'removed'`;
export const currentWork = sql<boolean>`${listed} AND ${inArray(sourceConnection.provider, [...OPENALEX_WORK_PROVIDERS])}`;

const counts = {
	sourceConnectionKey: itemSourceLink.sourceConnectionKey,
	sourceRecordKey: itemSourceLink.sourceRecordKey,
	provider: sourceConnection.provider,
	displayName: sourceConnection.displayName,
	externalScopeKey: sourceConnection.externalScopeKey,
	citedByCount: itemCitationMetric.citedByCount,
	referencedWorksCount: itemCitationMetric.referencedWorksCount,
	observedAt: itemCitationMetric.observedAt,
};

const linkedSource = [sourceConnection, eq(sourceConnection.key, itemSourceLink.sourceConnectionKey)] as const;
const linkCounts = [itemCitationMetric, and(
	eq(itemCitationMetric.itemKey, itemSourceLink.itemKey),
	eq(itemCitationMetric.sourceConnectionKey, itemSourceLink.sourceConnectionKey),
)] as const;

/** The citations page only needs links that have counts. */
export function readSourceCounts(database: Reader, key: string) {
	return database.select(counts)
		.from(itemSourceLink)
		.innerJoin(...linkedSource)
		.innerJoin(...linkCounts)
		.where(eq(itemSourceLink.itemKey, key))
		.orderBy(asc(itemSourceLink.sourceConnectionKey))
		.prepare("record_citation_metrics").execute();
}

/** A record keeps all its source links. Each can have at most one set of counts. */
function readSourceLinks(database: Reader, keys: readonly string[]) {
	const records = recordRead(keys);
	return database.select({
		...counts,
		itemKey: itemSourceLink.itemKey,
		listed,
		currentWork,
	})
		.from(itemSourceLink)
		.innerJoin(...linkedSource)
		.leftJoin(...linkCounts)
		.where(records.match(itemSourceLink.itemKey))
		.orderBy(asc(itemSourceLink.itemKey), asc(itemSourceLink.sourceConnectionKey))
		.prepare(records.name("record_sources")).execute();
}

type SourceLink = Awaited<ReturnType<typeof readSourceLinks>>[number];
export type SourceCount = Pick<SourceLink, keyof typeof counts>;

/** A removed source no longer lists the record, but its work ID and counts stay with the record. */
export async function readItemSources(database: Reader, keys: readonly string[]) {
	const byItem = new Map<string, SourceLink[]>();
	for (const chunk of chunkValues([...keys], 1_000)) {
		const rows = await readSourceLinks(database, chunk);
		for (const [key, links] of Map.groupBy(rows, row => row.itemKey)) byItem.set(key, links);
	}
	const linksOf = (key: string) => byItem.get(key) ?? [];
	return {
		linksOf,
		workKeys: keys.filter(key => linksOf(key).some(link => link.currentWork)),
		sourcesOf: (key: string) => linksOf(key).filter(link => link.listed).map(link => link.sourceConnectionKey),
		workOf: (key: string) => linksOf(key).findLast(link => isOpenAlexWorkProvider(link.provider) && /^W[1-9]\d*$/u.test(link.sourceRecordKey))?.sourceRecordKey ?? null,
	};
}
