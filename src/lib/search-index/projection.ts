import { resolveCountryFocus } from "@/lib/country-focus";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { sourceConnection } from "@opendeved/evidence-library-core";

import {
	isPublicTopLevelItem,
	LIBRARY_OWNED_PAYLOAD_FIELDS,
} from "@/lib/admin/item-fields";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db/database-schema";
import {
	type DatabaseTransaction,
	withCancellableDatabaseTransaction,
} from "@/db/cancellable-transaction";
import { collection } from "@/db/schema/tables/collection";
import { item } from "@/db/schema/tables/item";
import { communityAddedAt, itemColumns, itemMetadataColumns, publicationReceipt } from "@/db/item-columns";
import { itemInstitution } from "@/db/schema/tables/itemInstitution";
import { institutionCountry } from "@/db/schema/tables/institutionCountry";
import {
	INSTITUTION_FILTER_FIELD,
	institutionNameKey,
} from "@/config/library-config/institutions";
import { itemToCollection } from "@/db/schema/tables/itemToCollection";
import { itemMemberships, itemTags, readItemTags } from "@/lib/item-memberships";
import { collectionBranchKeys } from "@/lib/collections";
import { matchesItemKeys } from "@/db/record-queries";
import { itemReading } from "@/db/schema/readings";
import { studyReadingOf } from "@/lib/readings/reading";
import { SURE, UNCERTAIN } from "@/lib/readings/study-types";
import { contentHashOf, readingText } from "@/lib/readings/reading-text";
import type { StudyTypeKey } from "@/lib/readings/study-types";
import { chunkValues } from "@/lib/chunk-values";
import { sourceCitationMetrics } from "@/lib/links/citation-metrics";
import { readOpenAccess } from "./open-access";
import { readItemSources } from "./item-sources";
import { getPublicItemLinksForKeys } from "@/lib/links/item-links";
import { filterPublicAttachments, filesHiddenFor, heldPdf, ownOpenAccess, shownFile } from "@/lib/attachment-visibility";
import { hasAnyTag, publicRecordTagRules } from "@/lib/tags";
import { isVisiblePdfAttachment } from "@/lib/attachment-visibility";
import { PDF_PRESENCE_ATTRIBUTE, SOURCES_FIELD } from "@/lib/search-filter-constants";
import type { Item } from "@/app/api/item/types";
import { bibliographicDateSearchFields } from "@/lib/bibliographic-date";
import { resolvePublicDoi } from "@/lib/publication/publication-identifier-summary";
import { identifierSources, identifierSummary, readPublicIdentifiers } from "@/lib/publication/public-identifiers";
import { resolveTopicAncestry } from "@/lib/topics/catalog";

export type SearchProjectionEvent = {
	entityKey: string;
	entityType: "collection" | "item";
};

export type ItemSearchDocument = Record<string, unknown> & {
	collections: string[];
	collectionsAncestry: string[];
	deleted: number;
	key: string;
	provider: string;
	revision: number;
	sourceConnectionKey: string;
	sourceExternalScopeKey: string | null;
	sourceRecordKey: string;
	tags: string[];
	topicAncestors: string[];
	topics: string[];
};

export type SearchProjectionPlan = {
	deleteKeys: string[];
	documents: ItemSearchDocument[];
	/**
	 * The removed keys that are records' own, for telling search engines whose pages are gone. A child's key is cleared
	 * from the index too, but a child has no page. Only the projection sets it; a hand-made plan has none to tell.
	 */
	removedRecordKeys?: string[];
};

type CollectionRow = Pick<
	typeof collection.$inferSelect,
	"key" | "parentCollection" | "deleted"
>;
type CollectionTree = ReadonlyMap<string, CollectionRow>;
type ItemRow = typeof item.$inferSelect;
type RecordContent = "full" | "metadata";
type SearchProjectionDatabase = Pick<Database | DatabaseTransaction, "select">;

/**
 * A record's study type for its search document: an editor's correction, else its reading while that was made from the
 * text the record has now; none until either.
 */
function readingFields(row: (Parameters<typeof studyReadingOf>[0] & { contentHash: string }) | undefined, record: ItemRow) {
	const current = row?.contentHash === contentHashOf(readingText(record.title, record.abstractNote)) ? row : undefined;
	const reading = studyReadingOf(current, record.studyType);
	if (!reading) return {};
	// The type as a library that shows uncertain types apart counts and filters it.
	const studyTypeShown = reading.by === "ai" && reading.confidence < SURE ? UNCERTAIN : reading.type;
	return { studyType: reading.type, studyTypeShown, reading };
}

export function uniqueSorted(values: Iterable<string>) {
	return [...new Set(values)].sort();
}


function collectionAncestry(
	directKeys: readonly string[],
	collectionsByKey: CollectionTree,
) {
	const output = new Set<string>();
	for (const directKey of directKeys) {
		let currentKey: string | null = directKey;
		const path = new Set<string>();
		while (currentKey) {
			if (path.has(currentKey)) {
				throw new Error(
					`Collection hierarchy contains a cycle at ${currentKey}`,
				);
			}
			path.add(currentKey);
			const current = collectionsByKey.get(currentKey);
			if (!current) break;
			if (current.deleted !== 1) output.add(current.key);
			currentKey = current.parentCollection;
		}
	}
	return uniqueSorted(output);
}

function splitValues(value: string | null) {
	return value
		? uniqueSorted(
				value
					.split("|")
					.map((entry) => entry.trim())
					.filter(Boolean),
			)
		: [];
}

/** The name a record's author is searched and filtered by: its full name, else its first and last names. */
export function creatorFullName(creator: { name?: string | null; firstName?: string | null; lastName?: string | null }) {
	return creator.name?.trim() || [creator.firstName, creator.lastName].filter(Boolean).join(" ").trim();
}

export function creatorNames(creators: ItemRow["creators"]) {
	return uniqueSorted((creators ?? []).map(creatorFullName).filter(Boolean));
}

function fullTextPages(value: string | null) {
	if (!value?.trim()) return [];
	const pages: Array<{ page: number; text: string }> = [];
	const pagePattern =
		/\*\*\|\|\s*PAGE\s+(\d+)\s*\|\|\*\*([\s\S]*?)(?=\*\*\|\|\s*PAGE\s+\d+\s*\|\|\*\*|$)/giu;
	for (const match of value.matchAll(pagePattern)) {
		const text = match[2]?.trim();
		if (text) pages.push({ page: Number(match[1]), text });
	}
	return pages.length > 0 ? pages : [{ page: 1, text: value.trim() }];
}

// A search document still needs page numbers when full-text search is off.
// In a metadata response even those are omitted.
function projectedText(children: ItemRow[], filesHidden: boolean, content: RecordContent, fullText: boolean) {
	if (content === "metadata") return {};
	const fullTextPDFs = children
		.filter(child => child.deleted !== 1 && shownFile(child, filesHidden))
		.map(child => {
			const pages = fullTextPages(child.fullTextPDF);
			return { key: child.key, fullTextPDF: fullText ? pages : pages.map(({ page }) => ({ page })) };
		})
		.filter(entry => entry.fullTextPDF.length > 0);
	return { fullTextPDFs };
}

function jsonValue(value: unknown): unknown {
	if (value instanceof Date) return value.toISOString();
	if (Array.isArray(value)) return value.map(jsonValue);
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.filter(
					([, child]) =>
						child !== null && child !== undefined && child !== "",
				)
				.map(([key, child]) => [key, jsonValue(child)]),
		);
	}
	return value;
}

function institutionNamesByItem(
	rows: readonly { itemKey: string; institutionName: string }[],
) {
	const names = new Map<string, string[]>();
	for (const row of rows) {
		const list = names.get(row.itemKey);
		if (list) list.push(row.institutionName);
		else names.set(row.itemKey, [row.institutionName]);
	}
	return (itemKey: string) => names.get(itemKey) ?? [];
}

/**
 * The countries of each record's authors' affiliations, as two-letter codes: an affiliation's country is the one the
 * library holds for its institution name (from OpenAlex, or set by an editor). A name with no known country adds none.
 */
async function authorCountriesByItem(
	database: SearchProjectionDatabase,
	rows: readonly { itemKey: string; institutionName: string }[],
) {
	const keys = [...new Set(rows.map((row) => institutionNameKey(row.institutionName)))];
	const known = new Map<string, string>();
	for (const chunk of chunkValues(keys, 1_000)) {
		const found = await database
			.select({ nameKey: institutionCountry.nameKey, countryCode: institutionCountry.countryCode })
			.from(institutionCountry)
			.where(inArray(institutionCountry.nameKey, chunk));
		for (const row of found) known.set(row.nameKey, row.countryCode);
	}
	const countries = new Map<string, Set<string>>();
	for (const row of rows) {
		const code = known.get(institutionNameKey(row.institutionName));
		if (code) countries.set(row.itemKey, (countries.get(row.itemKey) ?? new Set()).add(code));
	}
	return (itemKey: string) => [...(countries.get(itemKey) ?? [])].sort();
}

/**
 * Whether readers can read a PDF of the record: one not removed or hidden by tag. Files its record keeps from readers
 * count as none, though a link to a PDF elsewhere still does; the record is indexed again when an embargo ends
 * (`settleRecordFiles`).
 */
function readablePdf(hidden: boolean, children: readonly ItemRow[], tagsOf: (child: ItemRow) => string[] | undefined, hiddenTags: readonly string[]) {
	return children.some((child) => {
		// With its tags: a report's supplement isn't its record's PDF.
		const tags = tagsOf(child);
		return child.deleted !== 1 && !hasAnyTag(tags, hiddenTags) && shownFile(child, hidden) && isVisiblePdfAttachment({ ...child, tags });
	});
}

/** A record made here is open access by its licence and who may get its files; any other is looked up. */
const openAccessFor = (parent: ItemRow, lookedUp: () => boolean | null | undefined) => ownOpenAccess(parent) ?? lookedUp();

/** Keep the extracted text of attachments in the separate search field only. */
export function cleanRow(row: ItemRow) {
	const fields: [string, unknown][] = [];
	for (const field of Object.keys(row) as (keyof ItemRow)[]) {
		const value = row[field];
		if (value == null || value === "" || LIBRARY_OWNED_PAYLOAD_FIELDS.has(field)) continue;
		if (field === "fullTextPDF") continue;
		fields.push([field, jsonValue(value)]);
	}
	return Object.fromEntries(fields);
}

const NON_METADATA_SEARCH_FIELDS = new Set([
	"PDFCoverPageImage",
	"citation",
	"createdAt",
	"deleted",
	"deletedAt",
	"fullTextPDF",
	"key",
	"revision",
	"sourceConnectionKey",
	"sourceRecordKey",
	"updatedAt",
]);

function addSearchableValues(values: Set<string>, value: unknown) {
	if (typeof value === "string") {
		const text = value.trim();
		if (text) values.add(text);
	} else if (typeof value === "number" || typeof value === "boolean") {
		values.add(String(value));
	} else if (value && typeof value === "object") {
		for (const child of Array.isArray(value) ? value : Object.values(value)) addSearchableValues(values, child);
	}
}

export function metadataSearchValues(fields: ReturnType<typeof cleanRow>) {
	const values = new Set<string>();
	for (const [field, value] of Object.entries(fields)) {
		if (!NON_METADATA_SEARCH_FIELDS.has(field)) addSearchableValues(values, value);
	}
	return [...values].sort();
}

function readCollectionRows(database: SearchProjectionDatabase) {
	return database.select({
		key: collection.key,
		parentCollection: collection.parentCollection,
		deleted: collection.deleted,
	}).from(collection);
}

function collectionTree(rows: readonly CollectionRow[]): CollectionTree {
	return new Map(rows.map(row => [row.key, row]));
}

// Keep missing and child keys to remove old documents. Only children
// need a second key so their parent's search entry is refreshed too.
async function includeParentKeys(database: SearchProjectionDatabase, keys: Set<string>) {
	for (const part of chunkValues([...keys], 1_000)) {
		const children = await database.select({ parent: item.parentItem })
			.from(item)
			.where(and(matchesItemKeys(item.key, part), isNotNull(item.parentItem)));
		for (const child of children) if (child.parent) keys.add(child.parent);
	}
}

export async function resolveIndexEvents(
	database: SearchProjectionDatabase,
	events: readonly SearchProjectionEvent[],
) {
	const keys = new Set<string>();
	const branches: string[] = [];
	for (const event of events) {
		if (event.entityType === "collection") branches.push(event.entityKey);
		else keys.add(event.entityKey);
	}
	const collections = branches.length ? await readCollectionRows(database) : undefined;
	if (collections) {
		const affected = collectionBranchKeys(collections, branches);
		for (const part of chunkValues([...affected], 1_000)) {
			const members = await database.select({ key: itemToCollection.itemKey })
				.from(itemToCollection)
				.where(matchesItemKeys(itemToCollection.collectionKey, part));
			for (const member of members) keys.add(member.key);
		}
	}
	await includeParentKeys(database, keys);
	return { keys: [...keys].sort(), collections };
}

type Publication = LibraryServerConfig["services"]["publication"];

const institutionOrder = asc(itemInstitution.institutionName);
const recordInstitutions = sql<(typeof itemInstitution.$inferSelect)[] | null>`(
	select json_agg(${itemInstitution} order by ${institutionOrder}) from ${itemInstitution}
	where ${itemInstitution.itemKey} = ${item.key}
)`;

async function readProjectionRows(
	database: SearchProjectionDatabase,
	topLevelKeys: readonly string[],
	content: RecordContent,
	publication: Publication,
) {
	// With a single key, equality lets PostgreSQL reuse its plan. Fetch the record's
	// details at the same time. Batches read each list once across all the keys.
	const one = topLevelKeys.length === 1;
	const fields = content === "metadata" ? itemMetadataColumns : itemColumns;
	const itemRows = await database
		.select({
			item: itemMetadataColumns,
			...(one && { details: {
				...itemMemberships,
				...identifierSources(database, publication),
				institutions: recordInstitutions,
			} }),
			addedAt: communityAddedAt,
			reading: {
				screenedOut: itemReading.screenedOut, studyType: itemReading.studyType,
				typeConfidence: itemReading.typeConfidence, typedBy: itemReading.typedBy,
				input: itemReading.input, contentHash: itemReading.contentHash,
			},
			provider: sourceConnection.provider,
			sourceExternalScopeKey: sourceConnection.externalScopeKey,
		})
		.from(item)
		.innerJoin(
			sourceConnection,
			eq(item.sourceConnectionKey, sourceConnection.key),
		)
		.leftJoin(itemReading, eq(itemReading.itemKey, item.key))
		.leftJoin(...publicationReceipt)
		.where(one ? eq(item.key, topLevelKeys[0]) : matchesItemKeys(item.key, topLevelKeys))
		.orderBy(asc(item.key))
		.prepare(one ? "projection_parent" : "projection_parents").execute();
	// A record its sources screen out leaves the index, and comes back if a grade or source lets it in again.
	const activeParents = itemRows.filter(
		(row) => isPublicTopLevelItem(row.item) && row.item.deleted !== 1 && !row.reading?.screenedOut,
	);
	const records = activeParents.map(row => row.item);
	const activeParentKeys = records.map(record => record.key);
	const children = activeParentKeys.length ? await database.select({ ...fields, ...(one && { tags: itemTags(item.key) }) })
		.from(item)
		.where(one ? eq(item.parentItem, activeParentKeys[0]) : matchesItemKeys(item.parentItem, activeParentKeys))
		.orderBy(asc(item.key))
		.prepare(`projection_children_${content}${one ? "_one" : ""}`).execute() : [];
	const recordKeys = new Set(itemRows.filter(row => row.item.parentItem === null).map(row => row.item.key));
	return { activeParents, activeParentKeys, records, children, recordKeys };
}

async function readProjectionDetails(
	database: SearchProjectionDatabase,
	{ activeParents, activeParentKeys: keys, records, children }: Awaited<ReturnType<typeof readProjectionRows>>,
	publication: Publication,
) {
	const parent = activeParents[0];
	if (parent?.details) {
		const { item: record } = parent;
		const { identifiers, state, institutions, collectionKeys, tags } = parent.details;
		const tagsByItem = new Map(children.map(child => [child.key, child.tags ?? []]));
		tagsByItem.set(record.key, tags);
		return {
			tagsByItem,
			memberships: collectionKeys.map(collectionKey => ({ itemKey: record.key, collectionKey })),
			institutionRows: institutions ?? [],
			identifiersByItem: new Map([[record.key, identifierSummary(record, publication, identifiers, state)]]),
		};
	}

	const [tagsByItem, memberships, institutionRows, identifiersByItem] = await Promise.all([
		readItemTags(database, [...keys, ...children.map(child => child.key)]),
		database.select({ itemKey: itemToCollection.itemKey, collectionKey: itemToCollection.collectionKey })
			.from(itemToCollection)
			.where(matchesItemKeys(itemToCollection.itemKey, keys))
			.prepare("projection_collections").execute(),
		database.select().from(itemInstitution)
			.where(matchesItemKeys(itemInstitution.itemKey, keys))
			.orderBy(asc(itemInstitution.itemKey), institutionOrder)
			.prepare("projection_institutions").execute(),
		readPublicIdentifiers(database, records, publication),
	]);
	return { tagsByItem, memberships, institutionRows, identifiersByItem };
}

async function readMemberships(
	database: DatabaseTransaction,
	memberships: { itemKey: string; collectionKey: string }[],
	catalog?: CollectionTree,
) {
	const byItem = Map.groupBy(memberships, row => row.itemKey);
	// Without a shared tree, follow only these memberships. Unfiled records need no folder read.
	const byKey = catalog ?? collectionTree(await readAncestors(database, memberships.map(row => row.collectionKey)));
	return (key: string) => {
		const direct = uniqueSorted((byItem.get(key) ?? []).map(row => row.collectionKey));
		return { collections: direct, collectionsAncestry: collectionAncestry(direct, byKey) };
	};
}

async function readAncestors(database: DatabaseTransaction, keys: string[]) {
	if (!keys.length) return [];
	const { rows } = await database.execute<CollectionRow>(sql`
		WITH RECURSIVE ancestors AS (
			SELECT key, "parentCollection", deleted FROM ${collection}
			WHERE ${matchesItemKeys(collection.key, [...new Set(keys)])}
			UNION
			SELECT parent.key, parent."parentCollection", parent.deleted
			FROM ${collection} parent
			JOIN ancestors child ON parent.key = child."parentCollection"
		)
		SELECT * FROM ancestors
	`);
	return rows;
}

async function buildSearchProjectionPlanForKeys(
	database: DatabaseTransaction,
	config: LibraryServerConfig,
	topLevelKeys: readonly string[],
	index?: { catalogDatabase: Database; collections?: CollectionTree },
): Promise<SearchProjectionPlan> {
	if (!topLevelKeys.length) return { deleteKeys: [], documents: [] };
	// Only the indexer needs to read and split the text of PDF attachments.
	const content = index ? "full" : "metadata";
	const hiddenTags = config.content.tags.hidden;
	const { publication } = config.services;
	const rows = await readProjectionRows(database, topLevelKeys, content, publication);
	const { activeParents, activeParentKeys, records, children, recordKeys } = rows;
	if (!activeParentKeys.length) return projectionPlan(topLevelKeys, recordKeys, []);
	const [{ institutionRows, tagsByItem, identifiersByItem, memberships }, sources] = await Promise.all([
		readProjectionDetails(database, rows, publication),
		readItemSources(database, activeParentKeys),
	]);
	// The record's own institutions, and those plus its authors' affiliations.
	const institutionsOf = institutionNamesByItem(
		institutionRows.filter((row) => row.source === "record"),
	);
	const connectedInstitutionsOf = institutionNamesByItem(institutionRows);
	const authorCountriesOf = await authorCountriesByItem(
		database,
		institutionRows.filter((row) => row.source === "author"),
	);
	// Only linked works can have a snapshot. A DOI lookup can also belong to an unlinked record.
	const [linksByItem, openAccessOf, membershipsOf] = await Promise.all([
		getPublicItemLinksForKeys(database, activeParentKeys, { hiddenTags }),
		readOpenAccess(database, { records, workKeys: sources.workKeys }),
		readMemberships(database, memberships, index?.collections),
	]);
	const childrenByParent = Map.groupBy(children, child => child.parentItem);
	const directTopicIds = uniqueSorted(
		activeParents.flatMap(({ item: parent }) => parent.topics),
	);
	const topicNodes =
		config.topics.enabled && index && directTopicIds.length > 0
			? await resolveTopicAncestry(directTopicIds, {
					database: index.catalogDatabase,
					config,
				})
			: [];
	const topicsById = new Map(topicNodes.map((node) => [node.id, node]));
	const topicAncestry = (topicIds: readonly string[]) => {
		const ids = new Set<string>();
		for (const topicId of topicIds) {
			let current = topicsById.get(topicId);
			while (current && !ids.has(current.id)) {
				ids.add(current.id);
				current = current.parent
					? topicsById.get(current.parent)
					: undefined;
			}
		}
		return uniqueSorted(ids);
	};

	const documents = activeParents.map(
		({ item: parent, addedAt, reading, provider, sourceExternalScopeKey }) => {
			const parentChildren = childrenByParent.get(parent.key) ?? [];
			const citationMetrics = sourceCitationMetrics(sources.linksOf(parent.key));
			const links = linksByItem.get(parent.key) ?? {
				cites: [],
				citedBy: [],
				related: [],
			};
			const fields = cleanRow(parent);
			const attachments = parentChildren.map((child) => ({
				...cleanRow(child),
				tags: uniqueSorted(tagsByItem.get(child.key) ?? []),
			}));
			const filesHidden = filesHiddenFor(parent);
			const publicationIdentifiers = identifiersByItem.get(parent.key);
			const doi = resolvePublicDoi({
				DOI: parent.DOI, extra: parent.extra,
				publicationIdentifiers,
				attachments: parentChildren.map(child => ({
					url: child.url, deleted: child.deleted, tags: tagsByItem.get(child.key),
				})),
			}, hiddenTags);

			return {
				...fields,
				DOI: doi,
				// A stored PDF or a linked one: the AI can read either, even
				// when no text was extracted. The library's hidden tags always
				// apply, because the search filter cannot see attachment tags.
				[PDF_PRESENCE_ATTRIBUTE]: readablePdf(filesHidden, parentChildren, (child) => tagsByItem.get(child.key), hiddenTags),
				...bibliographicDateSearchFields(parent.date),
				communityAddedAt: addedAt.toISOString(),
				attachmentsData: attachments,
				citationMetrics,
				// What the citation sorts order by: the higher of the library's
				// own count and a source's (OpenAlex counts citations worldwide).
				citationCount: Math.max(
					links.citedBy.length,
					...citationMetrics.map((metric) => metric.citedByCount ?? 0),
				),
				...membershipsOf(parent.key),
				country: resolveCountryFocus(parent),
				authorCountry: authorCountriesOf(parent.key),
				deleted: parent.deleted ?? 0,
				fullNames: creatorNames(parent.creators),
				...projectedText(parentChildren, filesHidden, content, config.search.fullText),
				institution: institutionsOf(parent.key),
				// A name on the record and on an author is one facet value.
				[INSTITUTION_FILTER_FIELD]: [
					...new Map(
						connectedInstitutionsOf(parent.key).map((name) => [
							institutionNameKey(name),
							name,
						]),
					).values(),
				],
				links,
				// The licence its DOI goes out under, which its page shows beside the DOI. The record page reads this
				// projection from the database, so no search rebuild is needed for it.
				licence: parent.licence,
				// Who may get its files, which decides whether readers see them (`filesHiddenFor`) when it is read.
				fileAccess: parent.fileAccess,
				metadataSearch: metadataSearchValues(fields),
				// A record made here is open access by its own licence and who may get its files; any other is looked up.
				openAccess: openAccessFor(parent, () => openAccessOf(parent.key, doi)),
				openalexId: sources.workOf(parent.key),
				topicAncestors: topicAncestry(parent.topics),
				topics: config.topics.enabled ? uniqueSorted(parent.topics) : [],
				key: parent.key,
				provider,
				...(publicationIdentifiers ? { publicationIdentifiers } : {}),
				revision: parent.revision,
				// What kind of work it is, once read: filtered and counted by `studyType`, shown from `reading`.
				...readingFields(reading ?? undefined, parent),
				sourceConnectionKey: parent.sourceConnectionKey,
				sourceExternalScopeKey,
				sourceRecordKey: parent.sourceRecordKey,
				[SOURCES_FIELD]: sources.sourcesOf(parent.key),
				tags: uniqueSorted(tagsByItem.get(parent.key) ?? []),
			} satisfies ItemSearchDocument;
		},
	);
	return projectionPlan(topLevelKeys, recordKeys, documents);
}

function projectionPlan(topLevelKeys: readonly string[], recordKeys: Set<string>, documents: ItemSearchDocument[]) {
	const documentKeys = new Set(documents.map((document) => document.key));
	const deleteKeys = topLevelKeys.filter((key) => !documentKeys.has(key));
	return {
		deleteKeys,
		documents,
		removedRecordKeys: deleteKeys.filter((key) => recordKeys.has(key)),
	};
}

async function* plansForKeys(
	database: Database,
	config: LibraryServerConfig,
	select: (transaction: DatabaseTransaction) => Promise<{ keys: string[]; collections?: readonly CollectionRow[] }>,
	batchSize: number,
	signal?: AbortSignal,
) {
	// One batch can read its records in the transaction that found its keys.
	// Longer runs share a compact folder tree. Release the transaction and
	// the previous batch's PDF text before reading the next one.
	const start = await withCancellableDatabaseTransaction(database, signal, async transaction => {
		const { keys, collections } = await select(transaction);
		const batches = chunkValues(keys, batchSize);
		if (!batches.length) return;
		const tree = collections ?? (batches.length > 1 ? await readCollectionRows(transaction) : undefined);
		const index = { catalogDatabase: database, collections: tree && collectionTree(tree) };
		if (batches.length === 1) {
			return { plan: await buildSearchProjectionPlanForKeys(transaction, config, keys, index) };
		}
		return { batches, index };
	});
	if (!start) return;
	if (start.plan) {
		yield start.plan;
		return;
	}
	for (const keys of start.batches) {
		yield withCancellableDatabaseTransaction(database, signal, transaction =>
			buildSearchProjectionPlanForKeys(transaction, config, keys, start.index));
	}
}

export async function* generateSearchProjectionPlans(
	database: Database,
	config: LibraryServerConfig,
	events: readonly SearchProjectionEvent[],
	batchSize = 500,
	signal?: AbortSignal,
) {
	if (
		!Number.isSafeInteger(batchSize) ||
		batchSize < 1 ||
		batchSize > 1_000
	) {
		throw new Error(
			"projection batchSize must be an integer between 1 and 1,000",
		);
	}
	yield* plansForKeys(database, config, transaction => resolveIndexEvents(transaction, events), batchSize, signal);
}

export async function* generateFullSearchProjectionPlans(
	database: Database,
	config: LibraryServerConfig,
	batchSize = 500,
	signal?: AbortSignal,
) {
	yield* plansForKeys(database, config, async transaction => {
		const records = await transaction.select({ key: item.key })
			.from(item)
			.where(isNull(item.parentItem))
			.orderBy(asc(item.key));
		return { keys: records.map(row => row.key) };
	}, batchSize, signal);
}

/** Read the committed record with the same metadata projection used by search. */
export async function readPublicItem(
	database: Database,
	key: string,
	config: LibraryServerConfig,
): Promise<Item | null> {
	return (await readPublicItems(database, [key], config))[0] ?? null;
}

/**
 * Several committed records in one read, in the order given. Records that are
 * not public are left out, so a page of cards costs one projection, not one each.
 */
export async function readPublicItems(
	database: Database,
	keys: readonly string[],
	config: LibraryServerConfig,
): Promise<Item[]> {
	if (!keys.length) return [];
	return database.transaction(
		(transaction) => projectPublicItems(transaction, keys, config),
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

/** The public projection of these records as the given transaction sees them, which may include uncommitted changes. */
export async function projectPublicItems(
	transaction: DatabaseTransaction,
	keys: readonly string[],
	config: LibraryServerConfig,
): Promise<Item[]> {
	const plan = await buildSearchProjectionPlanForKeys(transaction, config, keys);
	const documents = new Map(
		plan.documents.map((document) => [document.key, document]),
	);
	return keys.flatMap((key) => {
		const document = documents.get(key);
		const result = document ? publicItemFrom(document, config) : null;
		return result ? [result] : [];
	});
}

/** A search document as readers get it: null when it is hidden, and without attachments they can't see. */
export function publicItemFrom(document: Pick<ItemSearchDocument, "tags">, config: LibraryServerConfig): Item | null {
	const rules = publicRecordTagRules(config, document.tags);
	if (!rules) return null;
	const result = document as unknown as Item;
	// Read before the files readers can't have are taken out.
	result.heldPdf = heldPdf(result, rules);
	result.attachmentsData = filterPublicAttachments(result, rules);
	if (result.fullTextPDFs) {
		const attachmentKeys = new Set(result.attachmentsData?.map((attachment) => attachment.key));
		result.fullTextPDFs = result.fullTextPDFs.filter(attachment => attachmentKeys.has(attachment.key));
	}
	return result;
}
