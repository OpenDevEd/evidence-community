import type { SourceProvider } from "@opendeved/evidence-library-core";

import type { Database, DatabaseTransaction } from "@/db/database-schema";
import { sourceDisplayLabel } from "@/lib/admin/source-label";
import { readSourceCounts, type SourceCount } from "@/lib/search-index/item-sources";
import { isOpenAlexWorkProvider } from "@/lib/source-providers";

export type SourceCitationMetric = {
	sourceConnectionKey: string;
	sourceLabel: string;
	provider: SourceProvider;
	/** The OpenAlex work these counts are for, whichever source the record itself came from. Null for another provider's counts, and in index documents written before it was kept. */
	workId?: string | null;
	citedByCount: number | null;
	referencedWorksCount: number | null;
	observedAt: string;
};

/** Both readers return links in source key order, the tie-breaker within a provider. */
export function sourceCitationMetrics(links: readonly SourceCount[]): SourceCitationMetric[] {
	const metrics: SourceCitationMetric[] = [];
	for (const row of links.toSorted((a, b) => a.provider.localeCompare(b.provider))) {
		if (!row.observedAt) continue;
		const openAlex = isOpenAlexWorkProvider(row.provider);
		const metric: SourceCitationMetric = {
			sourceConnectionKey: row.sourceConnectionKey,
			// These are OpenAlex's own counts, whichever search imported the work.
			// Readers see them under OpenScholar's name, where the full lists open.
			sourceLabel: openAlex
				? "Openscholar"
				: sourceDisplayLabel({
						key: row.sourceConnectionKey,
						provider: row.provider,
						displayName: row.displayName,
						externalScopeKey: row.externalScopeKey,
					}),
			provider: row.provider,
			workId: openAlex && /^W\d+$/.test(row.sourceRecordKey) ? row.sourceRecordKey : null,
			citedByCount: row.citedByCount,
			referencedWorksCount: row.referencedWorksCount,
			observedAt: row.observedAt.toISOString(),
		};
		// Overlapping OpenAlex searches report the same work: keep the newest count.
		const shown = openAlex
			? metrics.findIndex((existing) => isOpenAlexWorkProvider(existing.provider))
			: -1;
		if (shown === -1) metrics.push(metric);
		else if (metric.observedAt > metrics[shown]!.observedAt) metrics[shown] = metric;
	}
	return metrics;
}

export async function getSourceCitationMetrics(
	db: Database | DatabaseTransaction,
	itemKey: string,
): Promise<SourceCitationMetric[]> {
	return sourceCitationMetrics(await readSourceCounts(db, itemKey));
}
