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

const resolvedProfiles = z.object({ profiles: z.array(resolvedProfileSchema) });

/** Profiles and index creators as `/api/author-profiles` sends them, each with its own address. */
export const parseResolvedProfiles = (value: unknown): AuthorProfile[] =>
	resolvedProfiles.parse(value).profiles;

const authorCatalogSchema = z.object({
	profiles: z.array(authorProfileSchema),
	profileBaseUrl: z.url(),
});

/** Links a creator to a profile or an index person or organisation, under the name Openscholar has for them. */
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
	// A profile or an index person is a person, cited by family name.
	const { name: _name, ...person } = rest;
	return { ...person, ...personName(rest, profile.name), ...link };
}

/** The same words in any order: "Wang Wenxuan" and "Wenxuan Wang" are one name, split differently. */
export const sameName = (left: string, right: string) =>
	words(left) === words(right);

const words = (name: string) =>
	name.trim().toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");

/**
 * A name split that the record already has stays when the profile names the same words, in any order: a source that
 * put "Wang" last for "Wang Wenxuan" knew the family name. Otherwise the profile's name is split as Zotero splits one.
 */
function personName(
	creator: Pick<AdminCreator, "firstName" | "lastName">,
	full: string,
) {
	const { firstName = "", lastName = "" } = creator;
	return lastName.trim() && words(`${firstName} ${lastName}`) === words(full)
		? { firstName: firstName.trim(), lastName: lastName.trim() }
		: splitName(full);
}

/** A one-field name as first and last, as Zotero splits it: the last word is the last name, the rest the first. */
export function splitName(full: string) {
	const words = full.trim().split(/\s+/).filter(Boolean);
	const lastName = words.pop() ?? "";
	return { firstName: words.join(" "), lastName };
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
