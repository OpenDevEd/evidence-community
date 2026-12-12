import { itemInstitution } from "@/db/schema/tables/itemInstitution";
import { sql, desc } from "drizzle-orm";
import {
	institutionCountryCode,
	institutionCountryJoin,
} from "@/lib/institution-country-sql";
import { calculateHIndex } from "./citation-totals";
import { counted, type CountedLibrary } from "./citation-measure";

export type InstitutionStats = {
	institution: string;
	countryCode: string;
	itemCount: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	hIndex: number;
};

export type InstitutionYearStats = {
	institution: string;
	countryCode: string;
	year: string;
	itemCount: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	hIndex: number;
};

function citationSummary(stat: {
	itemCount: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	citationCounts: number[];
}) {
	return {
		itemCount: Number(stat.itemCount),
		totalCitations: Number(stat.totalCitations),
		avgCitationsPerItem: Number(stat.avgCitationsPerItem),
		hIndex: calculateHIndex(
			stat.citationCounts?.map((count) => Number(count)) || [],
		),
	};
}

/** A paper can name an institution directly and in its affiliations. Count it
 * once, both overall and in its year. Undated papers count only overall. */
export async function getInstitutionStats({ tx }: CountedLibrary) {
	const rows = await tx.select({
		institution: sql<string>`institution_name`,
		countryCode: sql<string>`country_code`,
		year: sql<number | null>`item_year`,
		itemCount: sql<number>`count(*)`,
		totalCitations: sql<number>`coalesce(sum(item_citations), 0)`,
		avgCitationsPerItem: sql<number>`coalesce(avg(item_citations), 0)`,
		citationCounts: sql<number[]>`array_agg(item_citations)`,
	}).from(sql`(
		SELECT DISTINCT
			${itemInstitution.institutionName} AS institution_name,
			${institutionCountryCode} AS country_code,
			${counted.key} AS item_key,
			${counted.year} AS item_year,
			${counted.citations} AS item_citations
		FROM ${itemInstitution}
		JOIN ${counted} ON ${counted.key} = ${itemInstitution.itemKey}
		${institutionCountryJoin(sql`${itemInstitution.institutionName}`)}
		WHERE ${itemInstitution.institutionName} <> ''
	) AS institution_items`)
		.groupBy(sql`institution_name, country_code, GROUPING SETS ((), (item_year))`)
		.having(sql`grouping(item_year) = 1 OR item_year IS NOT NULL`)
		.orderBy(desc(sql`item_year`), desc(sql`count(*)`));

	const institutions: InstitutionStats[] = [];
	const institutionsByYear: InstitutionYearStats[] = [];
	for (const row of rows) {
		const figures = {
			institution: row.institution.trim(),
			countryCode: row.countryCode || "",
			...citationSummary(row),
		};
		if (row.year === null) institutions.push(figures);
		else institutionsByYear.push({ ...figures, year: String(row.year) });
	}
	return { institutions, institutionsByYear };
}
