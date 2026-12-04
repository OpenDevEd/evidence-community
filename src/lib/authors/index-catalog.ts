import "server-only";
import { z } from "zod";
import { getLibraryConfig } from "@/config/library-config/server";
import { openAlexGet } from "@/lib/source-ingestion/openalex/client";
import { isIndexId, type AuthorProfile } from "./profiles";

/** People and organisations read at once for one search: a page of people, and the few organisations that match. */
const PEOPLE_PER_PAGE = 10;
const ORGANISATIONS_PER_PAGE = 5;
/** The last page the picker asks for: a name with more matches than that is better searched more closely. */
export const LAST_INDEX_PAGE = 50;
/** A person's or organisation's numbers barely move in an hour; a page that shows many creators reads them from the cache. */
const RESOLVE_CACHE_SECONDS = 3600;

const count = z.number().int().nonnegative().catch(0);
const topics = z
	.array(z.object({ display_name: z.string(), count }).loose())
	.nullish()
	.catch([]);
const personSchema = z
	.object({
		id: z.string(),
		display_name: z.string(),
		orcid: z.string().nullish(),
		works_count: count,
		cited_by_count: count,
		summary_stats: z
			.object({ h_index: z.number().nullish() })
			.loose()
			.nullish(),
		last_known_institutions: z
			.array(
				z
					.object({
						display_name: z.string(),
						country_code: z.string().nullish(),
					})
					.loose(),
			)
			.nullish()
			.catch([]),
		topics,
	})
	.loose();
const organisationSchema = z
	.object({
		id: z.string(),
		display_name: z.string(),
		ror: z.string().nullish(),
		country_code: z.string().nullish(),
		type: z.string().nullish(),
		works_count: count,
		cited_by_count: count,
		geo: z
			.object({
				city: z.string().nullish(),
				country: z.string().nullish(),
			})
			.loose()
			.nullish(),
		topics,
	})
	.loose();
const pageOf = <T extends z.ZodType>(row: T) =>
	z.object({
		meta: z.object({ count }).loose(),
		results: z.array(z.unknown()).transform((rows) =>
			rows.flatMap((value) => {
				const parsed = row.safeParse(value);
				return parsed.success ? [parsed.data as z.infer<T>] : [];
			}),
		),
	});

const shortId = (url: string) => url.split("/").at(-1) ?? url;
const topThree = (rows: z.infer<typeof topics>) =>
	(rows ?? [])
		.slice(0, 3)
		.map((topic) => ({ name: topic.display_name, papers: topic.count }));

/** Openscholar's page for an index person, which leads to their profile once one links them. */
function personOf(
	row: z.infer<typeof personSchema>,
	profileBase: string,
): AuthorProfile {
	const id = shortId(row.id);
	const institution = row.last_known_institutions?.[0];
	return {
		id,
		revision: 0,
		name: row.display_name,
		headline: "",
		affiliation: institution?.display_name ?? "",
		bio: "",
		website: "",
		linkedin: "",
		orcid: row.orcid ? shortId(row.orcid) : "",
		openalex: id,
		photo: null,
		url: new URL(`/authors/${id}`, profileBase).href,
		index: {
			papers: row.works_count,
			citations: row.cited_by_count,
			hIndex: row.summary_stats?.h_index ?? null,
			country: institution?.country_code ?? "",
			topics: topThree(row.topics),
		},
	};
}

/** An organisation, which Openscholar has no page for: it links to its ROR record. */
function organisationOf(
	row: z.infer<typeof organisationSchema>,
): AuthorProfile {
	const id = shortId(row.id);
	return {
		id,
		revision: 0,
		name: row.display_name,
		headline: "",
		affiliation: "",
		bio: "",
		website: "",
		linkedin: "",
		orcid: "",
		openalex: id,
		photo: null,
		url: row.ror ?? "",
		index: {
			papers: row.works_count,
			citations: row.cited_by_count,
			hIndex: null,
			country: row.country_code ?? "",
			topics: topThree(row.topics),
		},
		organisation: {
			place: [row.geo?.city, row.geo?.country].filter(Boolean).join(", "),
			type: row.type ?? "",
		},
	};
}

async function readJson(response: Response, what: string) {
	if (!response.ok)
		throw new Error(
			`The index answered HTTP ${response.status} for ${what}: ${(await response.text()).slice(0, 300)}`,
		);
	return response.json() as Promise<unknown>;
}

async function indexAccess() {
	const config = await getLibraryConfig();
	// Every community gets Openscholar's key; one without falls back to OpenAlex's shared allowance.
	const apiKey = config.services.openAlex?.apiKey;
	return {
		apiKey,
		profileBase: new URL(config.authentication.openScholar.libraryUrl)
			.origin,
	};
}

/** A page of the people, and the first organisations, whose names match. */
export async function searchIndexCreators(
	search: string,
	page: number,
	signal?: AbortSignal,
) {
	const { apiKey, profileBase } = await indexAccess();
	const init = {
		signal: AbortSignal.any([
			AbortSignal.timeout(8_000),
			...(signal ? [signal] : []),
		]),
		cache: "no-store" as const,
	};
	const [people, organisations] = await Promise.all([
		openAlexGet(
			apiKey,
			"/authors",
			{
				search,
				per_page: String(PEOPLE_PER_PAGE),
				page: String(page + 1),
			},
			init,
		).then((response) => readJson(response, "authors")),
		openAlexGet(
			apiKey,
			"/institutions",
			{
				search,
				per_page: String(ORGANISATIONS_PER_PAGE),
				page: String(page + 1),
			},
			init,
		).then((response) => readJson(response, "institutions")),
	]);
	const peoplePage = pageOf(personSchema).parse(people);
	const organisationPage = pageOf(organisationSchema).parse(organisations);
	return {
		people: peoplePage.results.map((row) => personOf(row, profileBase)),
		peopleCount: peoplePage.meta.count,
		organisations: organisationPage.results.map(organisationOf),
		organisationCount: organisationPage.meta.count,
		more:
			page < LAST_INDEX_PAGE &&
			((page + 1) * PEOPLE_PER_PAGE < peoplePage.meta.count ||
				(page + 1) * ORGANISATIONS_PER_PAGE <
					organisationPage.meta.count),
	};
}

/** The index people and organisations creators link, by ID; one the index can't read is left out, so callers keep the name they have. */
export async function readIndexCreators(
	ids: readonly string[],
): Promise<AuthorProfile[]> {
	const unique = [...new Set(ids)].filter(isIndexId);
	if (!unique.length) return [];
	const { apiKey, profileBase } = await indexAccess();
	const rows = await Promise.all(
		unique.map(async (id) => {
			const organisation = id.startsWith("I");
			try {
				const response = await openAlexGet(
					apiKey,
					`/${organisation ? "institutions" : "authors"}/${id}`,
					{},
					{
						signal: AbortSignal.timeout(8_000),
						next: { revalidate: RESOLVE_CACHE_SECONDS },
					},
				);
				const body = await readJson(response, id);
				// A merged record answers under its new ID; the creator keeps the one it saved.
				if (organisation) {
					const row = organisationSchema.safeParse(body);
					return row.success
						? { ...organisationOf(row.data), id }
						: null;
				}
				const row = personSchema.safeParse(body);
				return row.success
					? { ...personOf(row.data, profileBase), id }
					: null;
			} catch (error) {
				console.error("Reading a creator from the index failed", {
					id,
					error,
				});
				return null;
			}
		}),
	);
	return rows.filter((row) => row !== null);
}
