import { z } from "zod";
import type { AdminCreator } from "@/lib/admin/types";

const authorProfileSchema = z.object({
	id: z.string(),
	revision: z.number(),
	name: z.string(),
	headline: z.string(),
	affiliation: z.string(),
	bio: z.string(),
	website: z.string(),
	linkedin: z.string(),
	orcid: z.string(),
	openalex: z.string(),
	photo: z.string().nullable(),
	canEdit: z.boolean().optional(),
});
export type AuthorProfile = z.infer<typeof authorProfileSchema> & {
	url: string;
	/** Set for a person or organisation from the index, which has no profile: what Openscholar shows of them. */
	index?: {
		papers: number;
		citations: number;
		hIndex: number | null;
		country: string;
		topics: { name: string; papers: number }[];
	};
	/** Set for an organisation from the index, which becomes an organisation creator. */
	organisation?: { place: string; type: string };
};

/** A person's or organisation's ID in Openscholar's index: `A…` or `OSA…` for a person, `I…` for an organisation. */
export const INDEX_ID = /^(?:A|OSA|I)\d{1,20}$/;
export const isIndexId = (id: string) => INDEX_ID.test(id);

/** The profile or index person a creator is linked to, by the ID either is read by. */
export const linkedId = (creator: {
	authorProfileId?: string;
	indexId?: string;
}) => creator.authorProfileId ?? creator.indexId;
const resolvedProfileSchema = authorProfileSchema.extend({
	url: z.string(),
	index: z
		.object({
			papers: z.number(),
			citations: z.number(),
			hIndex: z.number().nullable(),
			country: z.string(),
			topics: z.array(z.object({ name: z.string(), papers: z.number() })),
		})
		.optional(),
	organisation: z.object({ place: z.string(), type: z.string() }).optional(),
});

/** Profiles and index creators as `/api/author-profiles` sends them, each with its own address. */
export const parseResolvedProfiles = (value: unknown): AuthorProfile[] =>
	z.object({ profiles: z.array(resolvedProfileSchema) }).parse(value)
		.profiles;

const authorCatalogSchema = z.object({
	profiles: z.array(authorProfileSchema),
	profileBaseUrl: z.url(),
});

/** OpenScholar stores a full name. Preserve it without guessing given/family names. */
export function creatorFromProfile<T extends AdminCreator>(
	creator: T,
	profile: Pick<AuthorProfile, "id" | "name" | "index" | "organisation">,
) {
	const {
		authorProfileId: _profile,
		indexId: _index,
		organization: _organization,
		...rest
	} = creator;
	const link = profile.index
		? { indexId: profile.id }
		: { authorProfileId: profile.id };
	if (profile.organisation) {
		const { firstName: _first, lastName: _last, ...organisation } = rest;
		return {
			...organisation,
			name: profile.name,
			organization: true as const,
			...link,
		};
	}
	// A profile or an index person is a person.
	if (typeof rest.name === "string")
		return { ...rest, name: profile.name, ...link };
	return { ...rest, firstName: "", lastName: profile.name, ...link };
}

export function parseAuthorCatalog(value: unknown) {
	const result = authorCatalogSchema.parse(value);
	return {
		...result,
		profiles: result.profiles.map((profile) => ({
			...profile,
			url: new URL(`/authors/${profile.id}`, result.profileBaseUrl).href,
		})),
	};
}

const authorPageSchema = authorCatalogSchema.extend({
	continueCursor: z.string().nullable(),
	isDone: z.boolean(),
});
export function parseAuthorPage(value: unknown) {
	const result = authorPageSchema.parse(value);
	return { ...result, ...parseAuthorCatalog(result) };
}
export type AuthorPageRequest = { search: string; cursor: string | null };
