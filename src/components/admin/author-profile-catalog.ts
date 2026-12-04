import { z } from "zod";
import {
	parseResolvedProfiles,
	parseAuthorCatalog,
	parseAuthorPage,
	type AuthorPageRequest,
} from "@/lib/authors/profiles";

async function requestAuthorProfiles(body: object): Promise<unknown> {
	const response = await fetch("/api/admin/author-profiles", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const result = await response.json();
	if (!response.ok)
		throw new Error(
			typeof result.error === "string"
				? result.error
				: (result.error?.message ?? "Unable to load author profiles"),
		);
	return result;
}

const indexPageSchema = z
	.object({
		people: z.unknown(),
		peopleCount: z.number(),
		organisations: z.unknown(),
		organisationCount: z.number(),
		more: z.boolean(),
	})
	.transform(({ people, organisations, ...page }) => ({
		...page,
		people: parseResolvedProfiles({ profiles: people }),
		organisations: parseResolvedProfiles({ profiles: organisations }),
	}));

export async function loadAuthorPage({ search, cursor }: AuthorPageRequest) {
	return parseAuthorPage(
		await requestAuthorProfiles({
			operation: "search",
			search,
			paginationOpts: { cursor, numItems: 12 },
		}),
	);
}

export async function createAuthorProfile(name: string) {
	const result = parseAuthorCatalog(
		await requestAuthorProfiles({ operation: "create", name }),
	);
	const profile = result.profiles[0];
	if (!profile) throw new Error("The new author profile was not returned.");
	return profile;
}

/** A page of the people, and the first organisations, with papers on Openscholar whose names match. */
export async function loadIndexCreators({
	search,
	page,
}: {
	search: string;
	page: number;
}) {
	return indexPageSchema.parse(
		await requestAuthorProfiles({ operation: "index", search, page }),
	);
}
