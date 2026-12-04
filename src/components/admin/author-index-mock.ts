import type { AuthorProfile } from "@/lib/authors/profiles";

// Mock only: the real build asks Openscholar's author-profiles service, which reads the active index.
// The mock reads OpenAlex's public API from the browser so the names, counts and topics are real.

const PER_PAGE = 10;

type OpenAlexAuthor = {
	id: string;
	display_name: string;
	orcid: string | null;
	works_count: number;
	cited_by_count: number;
	summary_stats?: { h_index?: number };
	last_known_institutions?: {
		display_name: string;
		country_code?: string | null;
	}[];
	topics?: { display_name: string; count: number }[];
};

type OpenAlexInstitution = {
	id: string;
	display_name: string;
	ror: string | null;
	country_code: string | null;
	type: string | null;
	works_count: number;
	cited_by_count: number;
	geo?: { city?: string | null; country?: string | null };
	topics?: { display_name: string; count: number }[];
};

/** An index author's or organisation's ID, which a creator links instead of a profile's. */
export const isIndexAuthorId = (id: string) => /^(?:A|OSA|I)\d+$/.test(id);

async function readOrganisations(params: Record<string, string>) {
	const url = new URL("https://api.openalex.org/institutions");
	for (const [key, value] of Object.entries(params))
		url.searchParams.set(key, value);
	url.searchParams.set(
		"select",
		"id,display_name,ror,country_code,type,works_count,cited_by_count,geo,topics",
	);
	const response = await fetch(url);
	if (!response.ok) throw new Error("Could not search the index.");
	const body = (await response.json()) as {
		meta: { count: number };
		results: OpenAlexInstitution[];
	};
	return {
		count: body.meta.count,
		organisations: body.results.map(organisationProfile),
	};
}

/** An organisation from the index, as an organisation creator takes it. */
function organisationProfile(institution: OpenAlexInstitution): AuthorProfile {
	const id = institution.id.split("/").at(-1)!;
	return {
		id,
		revision: 0,
		name: institution.display_name,
		headline: "",
		affiliation: "",
		bio: "",
		website: "",
		linkedin: "",
		orcid: "",
		openalex: id,
		photo: null,
		url: institution.ror ?? "",
		index: {
			papers: institution.works_count,
			citations: institution.cited_by_count,
			hIndex: null,
			country: institution.country_code ?? "",
			topics: (institution.topics ?? []).slice(0, 3).map((topic) => ({
				name: topic.display_name,
				papers: topic.count,
			})),
		},
		organisation: {
			place: [institution.geo?.city, institution.geo?.country]
				.filter(Boolean)
				.join(", "),
			type: institution.type ?? "",
		},
	};
}

async function readAuthors(params: Record<string, string>) {
	const url = new URL("https://api.openalex.org/authors");
	for (const [key, value] of Object.entries(params))
		url.searchParams.set(key, value);
	url.searchParams.set(
		"select",
		"id,display_name,orcid,works_count,cited_by_count,summary_stats,last_known_institutions,topics",
	);
	const response = await fetch(url);
	if (!response.ok) throw new Error("Could not search the index.");
	const body = (await response.json()) as {
		meta: { count: number };
		results: OpenAlexAuthor[];
	};
	return { count: body.meta.count, authors: body.results.map(toProfile) };
}

/** A page of the index's authors and organisations for a name. */
export async function loadIndexAuthors({
	search,
	page,
}: {
	search: string;
	page: number;
}) {
	const params = {
		search,
		"per-page": String(PER_PAGE),
		page: String(page + 1),
	};
	const [people, organisations] = await Promise.all([
		readAuthors(params),
		readOrganisations({ ...params, "per-page": "5" }),
	]);
	return {
		...people,
		organisations: organisations.organisations,
		organisationCount: organisations.count,
		more:
			(page + 1) * PER_PAGE < people.count ||
			(page + 1) * 5 < organisations.count,
	};
}

/** The index authors and organisations that creators link, by their IDs. */
export async function readIndexAuthors(ids: string[]) {
	const people = ids.filter((id) => !id.startsWith("I"));
	const organisations = ids.filter((id) => id.startsWith("I"));
	const [authors, institutions] = await Promise.all([
		people.length
			? readAuthors({
					filter: `ids.openalex:${people.join("|")}`,
					"per-page": "100",
				})
			: null,
		organisations.length
			? readOrganisations({
					filter: `ids.openalex:${organisations.join("|")}`,
					"per-page": "100",
				})
			: null,
	]);
	return [
		...(authors?.authors ?? []),
		...(institutions?.organisations ?? []),
	];
}

/** An author from the index, in the shape the creator card takes, with the numbers the picker shows. */
function toProfile(author: OpenAlexAuthor): AuthorProfile {
	const id = author.id.split("/").at(-1)!;
	const institution = author.last_known_institutions?.[0];
	return {
		id,
		revision: 0,
		name: author.display_name,
		headline: "",
		affiliation: institution?.display_name ?? "",
		bio: "",
		website: "",
		linkedin: "",
		orcid: author.orcid?.replace("https://orcid.org/", "") ?? "",
		openalex: id,
		photo: null,
		url: `https://openscholar.ai/authors/${id}`,
		index: {
			papers: author.works_count,
			citations: author.cited_by_count,
			hIndex: author.summary_stats?.h_index ?? null,
			country: institution?.country_code ?? "",
			topics: (author.topics ?? []).slice(0, 3).map((topic) => ({
				name: topic.display_name,
				papers: topic.count,
			})),
		},
	};
}
