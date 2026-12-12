import { getCollaborationStats } from "./collaboration-stats";
import { item } from "@/db/schema/tables/item";
import { sql, desc } from "drizzle-orm";
import { calculateHIndex } from "./citation-totals";
import { percentage } from "./percentage";
import { COUNTRIES } from "@/constants/misc";
import { counted, type CountedLibrary } from "./citation-measure";
import {
	affiliationCountryJoin,
	institutionCountryCode,
} from "@/lib/institution-country-sql";

export type AuthorCountryStats = {
	countryCode: string;
	countryName: string;
	authorCount: number;
	itemCount: number;
	hIndex: number;
};

export type AuthorStats = {
	authorName: string;
	firstName: string;
	lastName: string;
	displayName: string;
	itemCount: number;
	totalCitations: number;
	avgCitationsPerItem: number;
	hIndex: number;
	countryCount: number;
	institutionCount: number;
	creatorTypes: string[];
	mostCommonCreatorType: string;
	countries: string[];
	institutions: string[];
	firstPublicationYear: number;
	lastPublicationYear: number;
	yearSpan: number;
	mostRecentYear: number;
};

export type AuthorProductivityStats = {
	totalAuthors: number;
	authorsWithMultipleWorks: number;
	avgItemsPerAuthor: number;
	maxItemsPerAuthor: number;
	productivityDistribution: {
		range: string;
		count: number;
		percentage: number;
	}[];
};

export type AuthorCollaborationStats = {
	soloAuthors: number;
	collaborativeAuthors: number;
	avgCollaboratorsPerAuthor: number;
	maxCollaboratorsPerAuthor: number;
	collaborationRate: number;
};

/** Expand the creator list and match affiliations once per publication. A missing
 * institution list contributes a row to author details. An explicit empty list
 * contributes only to productivity, as before. Unknown authors can still name a country. */
async function readAuthors({ tx }: CountedLibrary) {
	await tx.execute(sql`CREATE TEMP TABLE counted_creator ON COMMIT DROP AS
		SELECT
			nullif(coalesce(
				nullif(trim(concat_ws(' ', creator_data->>'firstName', creator_data->>'lastName')), ''),
				nullif(trim(creator_data->>'name'), '')
			), 'Unknown Author') AS author_name,
			creator_data->>'firstName' AS first_name,
			creator_data->>'lastName' AS last_name,
			creator_data->>'creatorType' AS creator_type,
			creator_data->'institutions' IS DISTINCT FROM '[]'::jsonb AS has_details,
			${counted.key} COLLATE "C" AS item_key,
			${counted.year} AS item_year,
			${counted.citations} AS item_citations,
			${counted.creators} - 1 AS collaborators,
			institution_data->>'display_name' AS institution_name,
			${institutionCountryCode} AS country_code
		FROM ${counted}
		JOIN ${item} ON ${item.key} = ${counted.key}
		CROSS JOIN LATERAL jsonb_array_elements(${item.creators}) AS creator_data
		LEFT JOIN LATERAL jsonb_array_elements(
			CASE WHEN jsonb_typeof(creator_data->'institutions') = 'array'
				THEN creator_data->'institutions' END
		) AS institution_data ON TRUE
		${affiliationCountryJoin}
		WHERE ${counted.creators} > 0`);
}

async function getAuthorCountries({ tx }: CountedLibrary): Promise<AuthorCountryStats[]> {
	// Exact grouping needs only byte equality here and in productivity.
	// Keep the library's collation for the ranked list of author names.
	const rows = await tx
		.select({
			countryCode: sql<string>`country_code`,
			authorCount: sql<number>`count(distinct author_name)::int`,
			itemCount: sql<number>`count(distinct item_key)::int`,
			citationCounts: sql<number[]>`array_agg(item_citations)`,
		})
		.from(sql`(
			SELECT DISTINCT country_code, author_name COLLATE "C" AS author_name, item_key, item_citations
			FROM pg_temp.counted_creator WHERE country_code <> '' AND author_name IS NOT NULL
		) AS country_author_items`)
		.groupBy(sql`country_code`)
		.orderBy(desc(sql`count(distinct item_key)`))
		.limit(50);

	return rows.map(({ countryCode, authorCount, itemCount, citationCounts }) => ({
		countryCode, authorCount, itemCount,
		countryName: COUNTRIES[countryCode as keyof typeof COUNTRIES] || countryCode,
		hIndex: calculateHIndex(citationCounts),
	}));
}

async function getAuthorship({ tx }: CountedLibrary) {
	const [summary] = await tx.select({
		total: sql<number>`count(*)::int`,
		average: sql<number>`avg(items)`.mapWith(Number),
		max: sql<number>`max(items)`.mapWith(Number),
		single: sql<number>`count(*) filter (where items = 1)::int`,
		twoToFive: sql<number>`count(*) filter (where items between 2 and 5)::int`,
		sixToTen: sql<number>`count(*) filter (where items between 6 and 10)::int`,
		elevenToTwenty: sql<number>`count(*) filter (where items between 11 and 20)::int`,
		twentyOneToFifty: sql<number>`count(*) filter (where items between 21 and 50)::int`,
		fiftyPlus: sql<number>`count(*) filter (where items > 50)::int`,
		solo: sql<number>`count(*) filter (where collaborators = 0)::int`,
		collaborative: sql<number>`count(*) filter (where collaborators > 0)::int`,
		avgCollaborators: sql<number>`avg(collaborators)`.mapWith(Number),
		maxCollaborators: sql<number>`max(collaborators)`,
	}).from(sql`(
		SELECT count(distinct item_key) AS items, max(collaborators) AS collaborators
		FROM pg_temp.counted_creator WHERE author_name IS NOT NULL GROUP BY author_name COLLATE "C"
	) AS authors`);

	const range = (range: string, count: number) => ({
		range,
		count,
		percentage: percentage(count, summary.total, 1),
	});
	return {
		authorProductivityStats: {
			totalAuthors: summary.total,
			authorsWithMultipleWorks: summary.total - summary.single,
			avgItemsPerAuthor: Number((summary.average || 0).toFixed(2)),
			maxItemsPerAuthor: summary.max || 0,
			productivityDistribution: [
				range("1 item", summary.single),
				range("2-5 items", summary.twoToFive),
				range("6-10 items", summary.sixToTen),
				range("11-20 items", summary.elevenToTwenty),
				range("21-50 items", summary.twentyOneToFifty),
				range("50+ items", summary.fiftyPlus),
			],
		} satisfies AuthorProductivityStats,
		authorCollaborationStats: {
			soloAuthors: summary.solo,
			collaborativeAuthors: summary.collaborative,
			avgCollaboratorsPerAuthor: Number((summary.avgCollaborators || 0).toFixed(2)),
			maxCollaboratorsPerAuthor: summary.maxCollaborators || 0,
			collaborationRate: percentage(summary.collaborative, summary.total),
		} satisfies AuthorCollaborationStats,
	};
}

export async function getAuthorStats(library: CountedLibrary) {
	await readAuthors(library);
	const authorCountries = await getAuthorCountries(library);
	return {
		authorCountries,
		...await getAuthorship(library),
		authorStats: await getDetailedAuthorStats(library),
		collaborationStats: await getCollaborationStats(library, authorCountries),
	};
}

async function getDetailedAuthorStats({ tx }: CountedLibrary): Promise<AuthorStats[]> {
	const detailedAuthorStatsResult = await tx
		.select({
			authorName: sql<string>`author_name`,
			firstName: sql<string>`first_name`,
			lastName: sql<string>`last_name`,
			itemCount: sql<number>`count(distinct item_key)`,
			totalCitations: sql<number>`coalesce(sum(item_citations), 0)`,
			citationCounts: sql<number[]>`array_agg(item_citations)`,
			countryCount: sql<number>`count(distinct country_code)`,
			institutionCount: sql<number>`count(distinct institution_name)`,
			creatorTypes: sql<string[]>`array_agg(distinct creator_type)`,
			countries: sql<string[]>`array_agg(distinct country_code)`,
			institutions: sql<string[]>`array_agg(distinct institution_name)`,
			firstPublicationYear: sql<number>`min(item_year)`,
			lastPublicationYear: sql<number>`max(item_year)`,
			mostRecentYear: sql<number>`max(item_year)`,
		})
		.from(sql`(
			SELECT DISTINCT author_name, first_name, last_name, creator_type, item_key, item_citations,
				item_year, institution_name, country_code
			FROM pg_temp.counted_creator WHERE author_name IS NOT NULL AND has_details
		) AS author_details`)
		.groupBy(sql`author_name, first_name, last_name`)
		.having(sql`count(distinct item_key) >= 2`) // Only prolific authors
		.orderBy(desc(sql`count(distinct item_key)`))
		.limit(200); // Reduced to top 200 most productive authors

	const authorStats = detailedAuthorStatsResult.map((stat) => {
		const hIndex = calculateHIndex(
			stat.citationCounts?.map((c) => Number(c)) || [],
		);
		const yearSpan =
			stat.lastPublicationYear > stat.firstPublicationYear
			? stat.lastPublicationYear - stat.firstPublicationYear + 1 
			: 1;
		
		// Determine most common creator type
		const creatorTypeCounts = stat.creatorTypes.reduce(
			(acc, type) => {
			acc[type] = (acc[type] || 0) + 1;
			return acc;
			},
			{} as Record<string, number>,
		);
		const mostCommonCreatorType =
			Object.entries(creatorTypeCounts).sort(
				([, a], [, b]) => b - a,
			)[0]?.[0] || "author";

		return {
			authorName: stat.authorName?.trim() || "",
			firstName: stat.firstName || "",
			lastName: stat.lastName || "",
			displayName:
				stat.firstName && stat.lastName
				? `${stat.firstName} ${stat.lastName}`.trim()
					: stat.authorName?.trim() || "",
			itemCount: Number(stat.itemCount),
			totalCitations: Number(stat.totalCitations),
			avgCitationsPerItem:
				Number(stat.itemCount) > 0
					? Number(
							(
								Number(stat.totalCitations) /
								Number(stat.itemCount)
							).toFixed(2),
						)
				: 0,
			hIndex,
			countryCount: Number(stat.countryCount),
			institutionCount: Number(stat.institutionCount),
			creatorTypes: stat.creatorTypes.filter(
				(type) => type && type.trim() !== "",
			),
			mostCommonCreatorType,
			countries: stat.countries.filter(
				(country) => country && country.trim() !== "",
			),
			institutions: stat.institutions.filter(
				(inst) => inst && inst.trim() !== "",
			),
			firstPublicationYear:
				Number(stat.firstPublicationYear) || new Date().getFullYear(),
			lastPublicationYear:
				Number(stat.lastPublicationYear) || new Date().getFullYear(),
			yearSpan,
			mostRecentYear:
				Number(stat.mostRecentYear) || new Date().getFullYear(),
		};
	});
	
	return authorStats;
}
