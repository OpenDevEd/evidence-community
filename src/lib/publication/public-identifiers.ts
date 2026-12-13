import { and, asc, eq, exists, or, sql } from "drizzle-orm";
import type { Database } from "@/db/database-schema";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { publicationIdentifier, publicationSyncState } from "@/db/schema/publication";
import { DOI_ATTACHMENT_TAG, type BibliographicDoiAttachment, type BibliographicDoiInput } from "./bibliographic-doi";
import { buildPublicationIdentifierSummary, resolvePublicDoi } from "./publication-identifier-summary";
import type { PublicationIdentifierSummary } from "./publication-display-adapter";
import { item } from "@/db/schema/tables/item";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { itemTags } from "@/lib/item-tags";
import { matchesItemKeys, prepareSingleRecord } from "@/db/record-queries";
import { publicItemVisibility } from "@/lib/public-item-visibility";

type DoiRecord = BibliographicDoiInput & { key: string };

/** Resolve the DOI shown on a public record, including its tagged files and
 * confirmed deposits. Callers supply only parents they have checked for visibility. */
export async function readPublicDois(
	database: Pick<Database, "select">,
	records: readonly DoiRecord[],
	publication: LibraryServerConfig["services"]["publication"],
	hiddenTags: readonly string[],
) {
	const [identifiers, attachments] = await Promise.all([
		readPublicIdentifiers(database, records, publication),
		readPublicDoiAttachments(database, records.map(record => record.key)),
	]);
	return new Map(records.map(({ key, DOI, extra }) => {
		const publicationIdentifiers = identifiers.get(key);
		return [key, {
			publicationIdentifiers,
			DOI: resolvePublicDoi({ DOI, extra, attachments: attachments.get(key), publicationIdentifiers }, hiddenTags),
		}];
	}));
}

/** Read only the published attachment metadata used to identify a DOI. */
async function readPublicDoiAttachments(database: Pick<Database, "select">, keys: readonly string[]) {
	const byParent = new Map<string, BibliographicDoiAttachment[]>();
	if (!keys.length) return byParent;
	const rows = await database.select({ parent: item.parentItem, url: item.url, tags: itemTags(item.key) })
		.from(item)
		.where(and(
			matchesItemKeys(item.parentItem, keys),
			publicItemVisibility(database, []),
			// Only narrow the candidates here. resolveBibliographicDoi owns the exact
			// tag match, including whitespace that PostgreSQL trim() leaves in place.
			exists(database.select({ key: itemToTag.itemKey }).from(itemToTag).where(and(
				eq(itemToTag.itemKey, item.key),
				sql`strpos(lower(${itemToTag.tagName}), ${DOI_ATTACHMENT_TAG}) > 0`,
			))),
		))
		.prepare("public_doi_attachments").execute();
	for (const row of rows) {
		if (!row.parent) continue;
		const attachments = byParent.get(row.parent) ?? [];
		attachments.push({ url: row.url, tags: row.tags });
		byParent.set(row.parent, attachments);
	}
	return byParent;
}

/** Batch-read current provider identifiers for records already checked for public access. */
export async function readPublicIdentifiers(
	database: Pick<Database, "select">,
	records: readonly DoiRecord[],
	publication: LibraryServerConfig["services"]["publication"],
) {
	const summaries = new Map<string, PublicationIdentifierSummary>();
	const activeParentKeys = records.map((record) => record.key);
	if (activeParentKeys.length === 0) return summaries;
	const [identifierRows, zenodoStateRows] = await Promise.all([
		prepareSingleRecord(activeParentKeys, "public_identifiers", database
			.select({
				doi: publicationIdentifier.doi,
				itemKey: publicationIdentifier.itemKey,
				lifecycle: publicationIdentifier.lifecycle,
				ownership: publicationIdentifier.ownership,
				registrar: publicationIdentifier.registrar,
				role: publicationIdentifier.role,
			})
			.from(publicationIdentifier)
			.where(
				and(
					matchesItemKeys(publicationIdentifier.itemKey, activeParentKeys),
					sql`${publicationIdentifier.isCurrent} = true`,
					or(
						and(
							eq(publicationIdentifier.registrar, "crossref"),
							eq(publicationIdentifier.environment, publication.crossref.environment),
						),
						and(
							eq(publicationIdentifier.registrar, "zenodo"),
							eq(publicationIdentifier.environment, publication.zenodo.environment),
						),
					),
				),
			)
			.orderBy(
				asc(publicationIdentifier.itemKey),
				asc(publicationIdentifier.registrar),
				asc(publicationIdentifier.role),
			)),
		database
			.select({
				itemKey: publicationSyncState.itemKey,
				zenodoParentId: publicationSyncState.zenodoParentId,
				zenodoRecordId: publicationSyncState.zenodoRecordId,
			})
			.from(publicationSyncState)
			.where(
				and(
					matchesItemKeys(publicationSyncState.itemKey, activeParentKeys),
					eq(publicationSyncState.provider, "zenodo"),
					eq(publicationSyncState.environment, publication.zenodo.environment),
				),
			).prepare("public_zenodo_state").execute(),
	]);
	const identifiersByItem = new Map<
		string,
		Array<(typeof identifierRows)[number]>
	>();
	for (const row of identifierRows) {
		const identifiers = identifiersByItem.get(row.itemKey) ?? [];
		identifiers.push(row);
		identifiersByItem.set(row.itemKey, identifiers);
	}
	const zenodoStateByItem = new Map(
		zenodoStateRows.map((row) => [row.itemKey, row]),
	);

	for (const record of records) {
		const key = record.key;
		const state = zenodoStateByItem.get(key);
		const identifiers = identifiersByItem.get(key);
		if (!identifiers && !state) continue;
		const summary = buildPublicationIdentifierSummary({
			identifiers: identifiers ?? [],
			bibliographicDoi: resolvePublicDoi(record),
			zenodoState: state
				? { ...state, environment: publication.zenodo.environment }
				: null,
		});
		if (summary) summaries.set(key, summary);
	}
	return summaries;
}
