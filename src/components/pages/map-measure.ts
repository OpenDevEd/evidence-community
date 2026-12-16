import { scopeWithoutWords } from "@/config/library-config/search";
import { COUNTRIES, COUNTRY_PARAMS } from "@/constants/misc";
import POPULATION from "@/constants/population.json";
import type { LibraryPublicConfig } from "@/config/library-config/schema";
import type { FilterValues } from "@/lib/filter-values";
import type { SearchQueryConfig } from "@/lib/search-query";
import { RESULT_PARAMS, type resultParams } from "@/lib/searchParams";
import { tagSelections } from "@/lib/tag-filters";

/** Only Documents limits the records without search text. The map centres on the default scope,
 * while the tooltips compare against every record. Default tag selections still filter a plain address. */
export function differentMapCounts(params: ReturnType<typeof resultParams>, { search, filters }: SearchQueryConfig, scope?: string) {
	return scopeWithoutWords(params.scope, search) !== scopeWithoutWords(scope, search) ||
		RESULT_PARAMS.some((key) => key !== "scope" && key !== "tags" && params[key].length > 0) ||
		Object.values(tagSelections(params.tags, filters.tagFilters)).some((ticked) => ticked.length > 0);
}

/** What a country's colour and place in the list show: its records for each million people living there, or its records. */
export const MEASURES = ["people", "records"] as const;
export type Measure = (typeof MEASURES)[number];

/** What places a record on the map: where it is about (its country focus), where its authors work, or the authors' institutions
 * themselves, over their countries. */
export const COUNTRY_MODES = ["focus", "authors", "institutions"] as const;
export type CountryMode = (typeof COUNTRY_MODES)[number];
/** The search field a mode counts, and the address list choosing a country goes into. Institutions shade the authors' countries. */
export const modeField = (mode: CountryMode) => (mode === "focus" ? "country" : "authorCountry");
export const modeParam = (mode: CountryMode) => (mode === "focus" ? "country" : "author_country");

const PEOPLE = POPULATION as Record<string, number>;

/** A country in the list: its records, and the value it is ranked and coloured by, none where its population is not known. */
export type CountryRow = { code: string; name: string; count: number; value: number | null };

/** Records for each million people, from the World Bank's 2025 population (SP.POP.TOTL). */
const perMillion = (code: string, count: number) => (PEOPLE[code] ? (count / PEOPLE[code]) * 1e6 : null);

/** A country's value in a measure: its records for each million people (none where its population is not known), or its records. */
export const measureOf = (code: string, count: number, measure: Measure) => (measure === "people" ? perMillion(code, count) : count);

/** Records for each million people for a country with records whose population is known; otherwise none. */
export const perPerson = (code: string | undefined, count: number) => (code && count ? perMillion(code, count) : null);

/** Only countries the region filter knows can be chosen, so only they are listed: largest first, those without a value last. */
export function countryRows(facet: Record<string, number>, measure: Measure): CountryRow[] {
	return Object.entries(facet)
		.flatMap(([code, count]) => (COUNTRY_PARAMS[code] && count ? [{ code, name: COUNTRIES[code] ?? code, count: Number(count), value: measureOf(code, Number(count), measure) }] : []))
		.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
}

/** The value that takes the full colour. Per person, a few small states (Monaco: 16 records, 38,000 people) sit far above the rest,
 * so the top 5% share the full colour and the others spread over the whole ramp. Records keep the busiest country as the top. */
export function scaleTop(rows: { value: number | null }[], measure: Measure) {
	const values = rows.flatMap((row) => (row.value ? [row.value] : []));
	if (!values.length) return 1;
	return measure === "people" ? values[Math.floor(values.length * 0.05)] : values[0];
}

/** The modes besides Country Focus a library offers. */
export type OfferedModes = { authors: boolean; institutions: boolean };

/** The authors' countries where some public record has one; the institutions where some record has one and the library's
 * institution filter isn't hidden, as the institutions are counted and chosen through it. Country Focus always. */
export const offeredModes = (institutionFilter: LibraryPublicConfig["filters"]["institution"]["mode"], values: FilterValues): OfferedModes => ({
	authors: values.authorCountries,
	institutions: institutionFilter !== "hidden" && values.institutions,
});

const offered = (mode: CountryMode, modes: OfferedModes) => mode === "focus" || modes[mode];

/** The mode the address asks for, where the library offers it: Country Focus otherwise. */
export const modeOf = (by: unknown, modes: OfferedModes): CountryMode => COUNTRY_MODES.find((mode) => mode === by && offered(mode, modes)) ?? "focus";

/** The modes the library offers. */
export const modesOf = (modes: OfferedModes) => COUNTRY_MODES.filter((mode) => offered(mode, modes));

/** What colours the countries: in the institutions' mode their records, as the circles already stand for institutions. */
export const shadeOf = (mode: CountryMode, measure: Measure): Measure => (mode === "institutions" ? "records" : measure);

/** What the panel lists in a mode: institutions in the institutions' mode, else countries. */
export const listOf = (mode: CountryMode) => (mode === "institutions" ? "institutions" : "countries");

/** A place's records in the whole library while the map is narrowed (`totals` given). Nothing where the library's counts don't
 * have it: an institution past the facets' limit, which isn't none. */
export const totalIn = (totals: Record<string, number> | undefined, key: string) => totals?.[key];
