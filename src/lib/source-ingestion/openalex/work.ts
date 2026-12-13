import { z } from "zod";

import { jsonObjectSchema, snapshotSchema } from "../source-json";

const text = z.string().nullish();
const count = z.number().int().nonnegative().nullish();
// readOpenAlexWork has already taken a detached JSON snapshot. Check the word
// positions without copying each array a second time.
const wordIndex = snapshotSchema(
	z.record(z.string(), z.array(z.number().int().nonnegative())),
	(value) => {
		if (!z.util.isPlainObject(value)) return undefined;
		for (const places of Object.values(value)) {
			if (!Array.isArray(places)) return undefined;
			for (const place of places) {
				if (!Number.isSafeInteger(place) || place < 0) return undefined;
			}
		}
		return value as Record<string, number[]>;
	},
);
const institutionSchema = z
	.object({
		id: text,
		display_name: text,
		country_code: text,
	})
	.loose();

const locationSchema = z
	.object({
		is_oa: z.boolean().nullish(),
		pdf_url: text,
		landing_page_url: text,
		version: text,
		source: z
			.object({
				id: text,
				display_name: text,
				type: text,
				issn_l: text,
				issn: z.array(z.string()).nullish(),
				host_organization: text,
				host_organization_name: text,
			})
			.loose()
			.nullish(),
	})
	.loose();

/** Only fields consumed by the mapper are constrained; the source payload stays intact. */
const openAlexWorkSchema = z
	.object({
		id: z.string().regex(/^(?:https?:\/\/openalex\.org\/)?W\d+$/u),
		title: text,
		display_name: text,
		type: text,
		type_crossref: text,
		doi: text,
		ids: z
			.object({ doi: text, pmid: text, pmcid: text })
			.loose()
			.nullish(),
		publication_date: text,
		publication_year: z.number().int().min(1).max(9999).nullish(),
		language: text,
		abstract_inverted_index: wordIndex.nullish(),
		biblio: z
			.object({
				volume: text,
				issue: text,
				first_page: text,
				last_page: text,
			})
			.loose()
			.nullish(),
		authorships: z
			.array(
				z
					.object({
						raw_author_name: text,
						author: z
							.object({ display_name: text })
							.loose()
							.nullish(),
						institutions: z.array(institutionSchema).nullish(),
					})
					.loose(),
			)
			.nullish(),
		primary_location: locationSchema.nullish(),
		best_oa_location: locationSchema.nullish(),
		locations: z.array(locationSchema).nullish(),
		cited_by_count: count,
		referenced_works_count: count,
		referenced_works: z
			.array(z.string().regex(/^(?:https?:\/\/openalex\.org\/)?W\d+$/u))
			.nullish(),
		is_retracted: z.boolean().nullish(),
		created_date: text,
		updated_date: text,
	})
	.loose();

export type OpenAlexWork = z.infer<typeof openAlexWorkSchema>;

export function readOpenAlexWork(input: unknown) {
	const raw = jsonObjectSchema.parse(input);
	return { raw, work: openAlexWorkSchema.parse(raw) };
}

/** OpenAlex's `open_access.is_oa` in a work as stored, or null when it has none. */
export function workIsOpenAccess(work: unknown) {
	const isOa = (work as { open_access?: { is_oa?: unknown } } | null | undefined)?.open_access?.is_oa;
	return typeof isOa === "boolean" ? isOa : null;
}
