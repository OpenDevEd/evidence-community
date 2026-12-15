import { and, eq, exists, or, sql } from "drizzle-orm";
import { alias, type SelectedFields } from "drizzle-orm/pg-core";
import type { Database } from "@/db/database-schema";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { publicationIdentifier as id, publicationSyncState as state } from "@/db/schema/publication";
import { DOI_ATTACHMENT_TAG, type BibliographicDoiInput } from "./bibliographic-doi";
import { buildPublicationIdentifierSummary, resolvePublicDoi, type PublicPublicationIdentifierRow, type PublicZenodoStateRow } from "./publication-identifier-summary";
import type { PublicationIdentifierSummary } from "./publication-display-adapter";
import { item } from "@/db/schema/tables/item";
import { itemToTag } from "@/db/schema/tables/itemToTag";
import { itemTags } from "@/lib/item-memberships";
import { matchesItemKeys, recordRead } from "@/db/record-queries";
import { publicItemVisibility, publicParentVisibility } from "@/lib/public-item-visibility";

type Reader = Pick<Database, "select">;
type Publication = LibraryServerConfig["services"]["publication"];
// Only full identifier summaries include the Zenodo record and parent IDs.
// Resolving the displayed DOI uses the current identifiers alone.
type Detail = "doi" | "summary";
type DoiRecord = BibliographicDoiInput & { key: string };

const idColumns = {
	doi: id.doi, lifecycle: id.lifecycle, ownership: id.ownership, registrar: id.registrar, role: id.role,
};
const stateColumns = {
	zenodoParentId: state.zenodoParentId, zenodoRecordId: state.zenodoRecordId,
};

// The partial unique index allows only one current DOI per record, registrar,
// environment and role. The summary looks each up by role, so no sort is needed.
function currentIdentifiers(publication: Publication) {
	return and(sql`${id.isCurrent} = true`, or(
		and(eq(id.registrar, "crossref"), eq(id.environment, publication.crossref.environment)),
		and(eq(id.registrar, "zenodo"), eq(id.environment, publication.zenodo.environment)),
	));
}

function currentZenodo(publication: Publication) {
	return and(eq(state.provider, "zenodo"), eq(state.environment, publication.zenodo.environment));
}

const file = alias(item, "doiFile");

function doiFiles(database: Reader, parent = eq(file.parentItem, item.key)) {
	return database.select({ parent: file.parentItem, url: file.url, tags: itemTags(file.key) }).from(file).where(and(
		parent,
		publicItemVisibility(database, [], file),
		// Only narrow candidates here. resolveBibliographicDoi owns the exact tag
		// match, including whitespace that PostgreSQL trim() leaves in place.
		exists(database.select({ key: itemToTag.itemKey }).from(itemToTag).where(and(
			eq(itemToTag.itemKey, file.key),
			sql`strpos(lower(${itemToTag.tagName}), ${DOI_ATTACHMENT_TAG}) > 0`,
		))),
	));
}

type Identifiers = PublicPublicationIdentifierRow[];
type State = Omit<PublicZenodoStateRow, "environment">;
type Sources = {
	identifiers: Identifiers | null;
	state?: State | null;
	files: BibliographicDoiInput["attachments"];
};

/** The record projection already has the files. Cards and citations also need the DOI files below. */
export function identifierSources(database: Reader, publication: Publication) {
	const ids = database.select(idColumns).from(id)
		.where(and(eq(id.itemKey, item.key), currentIdentifiers(publication)));
	const zenodo = database.select(stateColumns).from(state)
		.where(and(eq(state.itemKey, item.key), currentZenodo(publication)));
	return {
		identifiers: sql<Identifiers | null>`(select json_agg(i) from (${ids}) i)`,
		state: sql<State | null>`(select row_to_json(z) from (${zenodo}) z)`,
	};
}

/** Read the evidence for the displayed DOI with the parent. The caller limits which parents it can read. */
export function doiSources(database: Reader, publication: Publication, detail: Detail = "doi") {
	const { identifiers, state } = identifierSources(database, publication);
	return {
		identifiers,
		...(detail === "summary" && { state }),
		files: sql<Sources["files"]>`(select json_agg(f) from (${doiFiles(database)}) f)`,
	};
}

export function identifierSummary(record: BibliographicDoiInput, publication: Publication, identifiers?: Identifiers | null, state?: State | null) {
	if (!identifiers && !state) return;
	return buildPublicationIdentifierSummary({
		identifiers: identifiers ?? [],
		bibliographicDoi: resolvePublicDoi(record),
		zenodoState: state ? { ...state, environment: publication.zenodo.environment } : null,
	});
}

type DoiConfig = Pick<LibraryServerConfig, "services"> & Partial<Pick<LibraryServerConfig, "content">>;

function resolve(record: DoiRecord, publicationIdentifiers: PublicationIdentifierSummary | undefined, files: BibliographicDoiInput["attachments"], config: DoiConfig) {
	const { DOI, extra } = record;
	return {
		publicationIdentifiers,
		DOI: resolvePublicDoi({ DOI, extra, attachments: files, publicationIdentifiers }, config.content?.tags.hidden ?? []),
	};
}

/** Drizzle binds the reader, hidden tags and provider environments when it
 * builds the statement. Keep one statement per reader. Every request still
 * checks the supplied record keys and visibility in PostgreSQL. */
export function prepareDoiRead<T>(
	prepare: (db: Reader, hidden: readonly string[], publication: Publication) => T,
) {
	const statements = new WeakMap<Reader, { settings: string; query: T }>();
	return (db: Reader, config: LibraryServerConfig) => {
		const hidden = config.content.tags.hidden;
		const { publication } = config.services;
		const settings = JSON.stringify([hidden, publication.crossref.environment, publication.zenodo.environment]);
		let statement = statements.get(db);
		if (statement?.settings !== settings) {
			statement = { settings, query: prepare(db, hidden, publication) };
			statements.set(db, statement);
		}
		return statement.query;
	};
}

/** A single card or citation can read its DOI in the parent query. With a list,
 * fetch each kind of evidence in bulk to avoid a file lookup for every parent. */
export function publicRecordReader<Fields extends SelectedFields>(
	name: string,
	detail: Detail,
	columns: (db: Reader, hidden: readonly string[]) => Fields,
) {
	function reader(one: boolean) {
		return prepareDoiRead((db, hidden, publication) => {
			const fields = columns(db, hidden);
			const key = one ? eq(item.key, sql.placeholder("key")) : matchesItemKeys(item.key, sql.placeholder("keys"));
			return db.select({ key: item.key, ...fields, ...(one ? { sources: doiSources(db, publication, detail) } : {}) })
				.from(item).where(and(key, publicParentVisibility(db, hidden)))
				.prepare(`${name}_${one ? "one" : "many"}_${hidden.length}`);
		});
	}
	const single = reader(true);
	const batch = reader(false);
	return async (db: Reader, keys: readonly string[], config: LibraryServerConfig) => {
		const records = recordRead(keys).one
			? await single(db, config).execute({ key: keys[0] })
			: await batch(db, config).execute({ keys });
		const dois = await readPublicDois(db, records, config, detail);
		// Keep the private evidence out of cards and exports.
		return records.map(row => {
			const { sources: _sources, ...record } = row;
			return Object.assign(record, dois.get(row.key)!);
		});
	};
}

/** Fetch just the evidence the parent query didn't already supply. */
export async function readPublicDois(database: Reader, records: readonly (DoiRecord & { sources?: Sources })[], config: DoiConfig, detail: Detail = "doi") {
	const publication = config.services.publication;
	const missing = records.filter(record => !record.sources);
	const bulk = missing.length ? await batchSources(database, missing, publication, detail) : undefined;
	return new Map(records.map(record => {
		const { sources, key } = record;
		const identifiers = sources
			? identifierSummary(record, publication, sources.identifiers, sources.state)
			: bulk?.identifiers.get(key);
		const files = sources ? sources.files : bulk?.files.get(key);
		return [key, resolve(record, identifiers, files, config)];
	}));
}

async function batchSources(database: Reader, records: readonly DoiRecord[], publication: Publication, detail: Detail) {
	const parents = recordRead(records.map(record => record.key));
	const [identifiers, attachments] = await Promise.all([
		readPublicIdentifiers(database, records, publication, detail),
		doiFiles(database, parents.match(file.parentItem)).prepare(parents.name("public_doi_attachments")).execute(),
	]);
	return { identifiers, files: Map.groupBy(attachments, row => row.parent) };
}

/** Read provider identifiers in bulk when the caller has separate file data. */
export async function readPublicIdentifiers(database: Reader, records: readonly DoiRecord[], publication: Publication, detail: Detail = "summary") {
	const summaries = new Map<string, PublicationIdentifierSummary>();
	const keys = records.map(record => record.key);
	if (!keys.length) return summaries;
	const parents = recordRead(keys);
	const [ids, states] = await Promise.all([
		parents.prepareSingle("public_identifiers", database.select({ itemKey: id.itemKey, ...idColumns }).from(id)
			.where(and(parents.match(id.itemKey), currentIdentifiers(publication)))),
		detail === "doi" ? [] : database.select({ itemKey: state.itemKey, ...stateColumns }).from(state)
			.where(and(parents.match(state.itemKey), currentZenodo(publication))).prepare(parents.name("public_zenodo_state")).execute(),
	]);
	const byKey = Map.groupBy(ids, row => row.itemKey);
	const sync = new Map(states.map(row => [row.itemKey, row]));
	for (const record of records) {
		const value = identifierSummary(record, publication, byKey.get(record.key), sync.get(record.key));
		if (value) summaries.set(record.key, value);
	}
	return summaries;
}
