import { desc, sql } from "drizzle-orm";
import { CitationTotals } from "./citation-totals";
import { percentage } from "./percentage";
import { counted, type CountedLibrary } from "./citation-measure";

export type CitationStats = {
	totalItems: number;
	itemsWithCitations: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	maxCitations: number;
	citationPercentage: number;
	hIndex: number;
};

export type CreatorStats = {
	totalCreators: number;
	uniqueCreators: number;
	avgCreatorsPerItem: number;
	maxCreatorsPerItem: number;
};

/** Overall and yearly figures come from the same publication counts. Publications
 * without a year count in the total but never appear as a year of their own. */
export async function getCitationStats({ tx }: CountedLibrary, uniqueCreators: number) {
	const rows = await tx
		.select({
			year: counted.year,
			totalCreators: sql<number>`coalesce(sum(${counted.creators}), 0)`.mapWith(Number),
			avgCreatorsPerItem: sql<number>`coalesce(avg(${counted.creators}), 0)`.mapWith(Number),
			maxCreatorsPerItem: sql<number>`coalesce(max(${counted.creators}), 0)`,
			count: sql<number>`count(*)::int`,
			cited: sql<number>`count(*) filter (where ${counted.citations} > 0)::int`,
			total: sql<number>`coalesce(sum(${counted.citations}), 0)`.mapWith(Number),
			average: sql<number>`coalesce(avg(${counted.citations}), 0)`.mapWith(Number),
			max: sql<number>`coalesce(max(${counted.citations}), 0)`,
		})
		.from(counted)
		.groupBy(sql`ROLLUP (${counted.year})`)
		.having(sql`grouping(${counted.year}) = 1 OR ${counted.year} IS NOT NULL`)
		.orderBy(desc(counted.year));

	// DESC puts the overall (null) row first, including for an empty library.
	const [all, ...years] = rows;
	const totals = new CitationTotals();
	const histogram = await tx.select({ citations: counted.citations, items: sql<number>`count(*)::int` })
		.from(counted).where(sql`${counted.citations} > 0`).groupBy(counted.citations);
	for (const { citations, items } of histogram) totals.add(citations, items);

	return {
		creatorStats: {
			totalCreators: all.totalCreators,
			avgCreatorsPerItem: all.avgCreatorsPerItem,
			maxCreatorsPerItem: all.maxCreatorsPerItem,
			uniqueCreators,
		} satisfies CreatorStats,
		citationStats: {
			totalItems: all.count,
			itemsWithCitations: all.cited,
			totalCitations: all.total,
			avgCitationsPerItem: all.average,
			maxCitations: all.max,
			citationPercentage: percentage(all.cited, all.count),
			hIndex: totals.hIndex,
		} satisfies CitationStats,
		availableYears: years.filter(({ count }) => count >= 10).slice(0, 20).map(({ year }) => String(year)),
		yearDistribution: years.slice(0, 20).map(({ year, count }) => ({ year: String(year), count })),
		citationsByYear: years.filter(({ year }) => year !== null && year >= 2000).map(({ year, count, total, average }) => ({
			year: String(year), itemCount: count, totalCitations: total, avgCitationsPerItem: Number(average.toFixed(2)),
		})),
	};
}
