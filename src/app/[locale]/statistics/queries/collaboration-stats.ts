import { sql } from "drizzle-orm";
import { COUNTRIES } from "@/constants/misc";
import type { AuthorCountryStats } from "./author-stats";
import type { CountedLibrary } from "./citation-measure";
import { percentage } from "./percentage";

export type CollaborationStats = {
	totalItems: number;
	collaborativeItems: number;
	overallCollaborationRate: number;
	baseCountry: {
		countryCode: string;
		countryName: string;
		totalItems: number;
		collaborativeItems: number;
		collaborationRate: number;
	};
	countryCollaborationRates: {
		countryCode: string;
		countryName: string;
		totalItems: number;
		// All international collaborations (including with base country)
		internationalItems: number;
		internationalRate: number;
		// International collaborations excluding base country
		independentItems: number;
		independentRate: number;
		// Domestic/solo publications (no international collaboration)
		domesticItems: number;
		domesticRate: number;
	}[];
	topCollaborations: {
		country1: string;
		country2: string;
		country1Name: string;
		country2Name: string;
		collaborationCount: number;
	}[];
	collaborationMatrix: {
		[key: string]: {
			[key: string]: number;
		};
	};
};

async function countriesPerPaper({ tx }: CountedLibrary) {
	// Papers with the same set of countries add exactly the same pairs. Only
	// send the set and its frequency, in record key order for ties.
	return tx.select({
		countries: sql<string[]>`countries`,
		count: sql<number>`count(*)::int`,
	}).from(sql`(
		SELECT item_key, array_agg(DISTINCT country_code) AS countries
		FROM pg_temp.counted_creator WHERE country_code <> '' GROUP BY item_key
	) AS collaborations`).groupBy(sql`countries`).orderBy(sql`min(item_key)`);
}

function pairKey(first: string, second: string) {
	return first < second ? `${first}-${second}` : `${second}-${first}`;
}

function addPairs(pairs: Map<string, number>, countries: string[], count: number) {
	countries.sort();
	for (const [i, code] of countries.entries()) {
		for (let j = i + 1; j < countries.length; j++) {
			const key = pairKey(code, countries[j]);
			pairs.set(key, (pairs.get(key) ?? 0) + count);
		}
	}
}

function countCollaborations(groups: Awaited<ReturnType<typeof countriesPerPaper>>, baseCode: string) {
	const byCountry = new Map<string, { total: number; international: number; independent: number }>();
	const pairs = new Map<string, number>();
	let totalItems = 0;
	let collaborativeItems = 0;
	for (const { countries, count } of groups) {
		totalItems += count;
		const international = countries.length > 1;
		const independent = international && !countries.includes(baseCode);
		if (international) {
			collaborativeItems += count;
			addPairs(pairs, countries, count);
		}
		for (const code of countries) {
			const stats = byCountry.get(code) ?? { total: 0, international: 0, independent: 0 };
			stats.total += count;
			if (international) stats.international += count;
			if (independent) stats.independent += count;
			byCountry.set(code, stats);
		}
	}

	return { byCountry, pairs, totalItems, collaborativeItems };
}

export async function getCollaborationStats(library: CountedLibrary, authorCountries: AuthorCountryStats[]): Promise<CollaborationStats> {
	const { byCountry, pairs, totalItems, collaborativeItems } = countCollaborations(
		await countriesPerPaper(library), authorCountries[0]?.countryCode ?? "",
	);
	const topCollaborations = Array.from(pairs, ([pair, collaborationCount]) => {
		const [country1, country2] = pair.split("-");
		return {
			country1,
			country2,
			country1Name: COUNTRIES[country1 as keyof typeof COUNTRIES] || country1,
			country2Name: COUNTRIES[country2 as keyof typeof COUNTRIES] || country2,
			collaborationCount,
		};
	}).sort((a, b) => b.collaborationCount - a.collaborationCount).slice(0, 15);

	const matrixCountries = authorCountries.slice(0, 15).map(({ countryCode }) => countryCode);
	const collaborationMatrix = Object.fromEntries(matrixCountries.map((first) => [
		first,
		Object.fromEntries(matrixCountries.map((second) => [second, pairs.get(pairKey(first, second)) ?? 0])),
	]));
	const countryCollaborationRates = authorCountries.slice(0, 21).map(({ countryCode, countryName }) => {
		const { total = 0, international = 0, independent = 0 } = byCountry.get(countryCode) ?? {};
		return {
			countryCode, countryName,
			totalItems: total,
			internationalItems: international,
			internationalRate: percentage(international, total),
			independentItems: independent,
			independentRate: percentage(independent, total),
			domesticItems: total - international,
			domesticRate: percentage(total - international, total),
		};
	});
	const first = countryCollaborationRates[0];
	return {
		totalItems, collaborativeItems,
		overallCollaborationRate: percentage(collaborativeItems, totalItems),
		baseCountry: {
			countryCode: first?.countryCode ?? "",
			countryName: first?.countryName ?? "",
			totalItems: first?.totalItems ?? 0,
			collaborativeItems: first?.internationalItems ?? 0,
			collaborationRate: first?.internationalRate ?? 0,
		},
		countryCollaborationRates, topCollaborations, collaborationMatrix,
	};
}
