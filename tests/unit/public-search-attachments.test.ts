import { expect, it, vi } from "vitest";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { maximalLibraryConfig } from "../fixtures/library-config";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/actions", () => ({ areLinksValid: vi.fn() }));
vi.mock("next/cache", () => ({ cacheLife() {}, cacheTag() {} }));
vi.mock("@/app/api/collections/data", () => ({ getCollections: vi.fn(async () => []) }));
vi.mock("@/config/library-config/server", () => ({ getLibraryConfig: vi.fn() }));
const service = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock("@/lib/elasticsearch", () => ({ getSearchForConfig: async () => ({ alias: "library", client: service }) }));

/** An Elasticsearch answer holding these records. */
function found(records: Array<Record<string, unknown>>) {
	return { hits: { total: { value: records.length, relation: "eq" }, hits: records.map((record) => ({ _source: record, sort: [record.key] })) } };
}

/** What the last search asked Elasticsearch to send back. */
function sentFields() {
	return service.search.mock.lastCall?.[0]._source;
}
import { getLibraryConfig } from "@/config/library-config/server";
import { getCollections } from "@/app/api/collections/data";
import { getPublicItems, getPublicItemsByKeys, getPublicLabelsByKeys, resolveSearchRequest, resolveSearchTopicNodes } from "@/lib/search";
import { RuntimeCollectionConfigurationError } from "@/lib/collections";
import { POST as readBatch } from "@/app/api/items/batch/route";

it("uses the current public folders for match-any filters and records selected by key", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.filters.collectionsMatch.default = "any";
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	const time = new Date("2026-08-01T00:00:00Z");
	const parent = {
		key: "PARENT22", parentCollection: null, name: "Health", sourceConnectionKey: "native", sourceRecordKey: "PARENT22",
		createdAt: time, updatedAt: time, deletedAt: null, revision: 1, numItems: 2, numCollections: 1,
		deleted: 0, sortOrder: 1024, relations: null,
	};
	const middle = { ...parent, key: "MIDDLE22", sourceRecordKey: "MIDDLE22", parentCollection: parent.key, name: "Diet" };
	const child = { ...parent, key: "CHILD222", sourceRecordKey: "CHILD222", parentCollection: middle.key, name: "Nutrition" };
	const catalog = [parent, middle, child];
	vi.mocked(getCollections).mockResolvedValueOnce(catalog).mockResolvedValueOnce(catalog);
	const keys = [child.key, "MISSING2", parent.key];
	const nodes = await resolveSearchTopicNodes({ collections: keys }, config);
	const filters = (collections: string[]) => resolveSearchRequest({ collections }, config, nodes).finalFilters;
	expect(filters(keys)).toContainEqual({ field: "collectionsAncestry", in: [child.key] });
	expect(filters(["MISSING2", "MISSING3"])).toContainEqual({ field: "collectionsAncestry", in: ["MISSING2", "MISSING3"] });
	service.search.mockResolvedValue(found([{ key: "PUBAAAAA", title: "A record", collectionsAncestry: keys }]));
	const [record] = await getPublicItemsByKeys(["PUBAAAAA"]);
	expect(record.collectionsData).toStrictEqual([child, parent]);
});

it("removes hidden and deleted attachments, file note text and PDF full text from full search results", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.content.tags.hidden = ["hidden"];
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	service.search.mockResolvedValue(found([{
		key: "PUBAAAAA", title: "Published record", attachmentsData: [
			{ key: "VISIBLEA", deleted: 0, tags: [], url: "https://example.org/public.pdf", itemType: "Attachment", note: "<p>Kept on the file</p>" },
			{ key: "HIDDENAA", deleted: 0, tags: ["Hidden", "_r:doi"], url: "https://doi.org/10.5555/hidden" },
			{ key: "DELETEDD", deleted: 1, tags: [], url: "https://example.org/deleted.pdf" },
		],
	}]));
	const result = await getPublicItems({}, { includeHeavyFields: true });
	expect(result.items[0].attachmentsData).toEqual([
		{ key: "VISIBLEA", deleted: 0, tags: [], url: "https://example.org/public.pdf", itemType: "Attachment", note: null },
	]);
	expect(sentFields()).toEqual({ excludes: ["fullTextPDFs", "embedding", "embeddingHash", "embeddingModel", "topics", "topicAncestors"] });
});

it("gives list results only the attachments the item page shows, without unpublished note text", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.content.tags.hidden = ["hidden"];
	// The record's publish tags are its Zotero source's.
	const zotero = config.sources.find((source) => source.provider === "zotero")!;
	if (zotero.provider === "zotero") zotero.settings.pdfPublishing = { mode: "tagged", tags: ["_publish"] };
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	const attachment = { deleted: 0, parentItem: "PUBAAAAA", filename: null, title: null, url: null, PDFCoverPageImage: null, linkMode: null, itemType: "Attachment", note: null, fullTextPDF: [{ text: "body", page: 1 }] };
	service.search.mockResolvedValue(found([{
		key: "PUBAAAAA", title: "Published record", sourceConnectionKey: zotero.key, attachmentsData: [
			{ ...attachment, key: "COVERPDF", tags: [], filename: "report.pdf", PDFCoverPageImage: "cover.png" },
			{ ...attachment, key: "PLAINPDF", tags: [], filename: "draft.pdf" },
			{ ...attachment, key: "DOILINKA", tags: ["_r:doi"], linkMode: "linked_url", url: "https://doi.org/10.5281/zenodo.123" },
			{ ...attachment, key: "PUBNOTEA", itemType: "Note", tags: ["_publish"], note: "<p>Shown</p>" },
			{ ...attachment, key: "PRIVNOTE", itemType: "Note", tags: [], note: "<p>Private</p>" },
			{ ...attachment, key: "HIDNOTEA", itemType: "Note", tags: ["_publish", "hidden"], note: "<p>Hidden</p>" },
		],
	}]));
	const result = await getPublicItems({});
	const common = { parentItem: "PUBAAAAA", itemType: "Attachment", linkMode: null, title: null, filename: null, url: null, PDFCoverPageImage: null, note: null };
	expect(result.items[0].attachmentsData).toEqual([
		{ ...common, key: "COVERPDF", tags: [], filename: "report.pdf", PDFCoverPageImage: "cover.png" },
		{ ...common, key: "DOILINKA", tags: ["_r:doi"], linkMode: "linked_url", url: "https://doi.org/10.5281/zenodo.123" },
		{ ...common, key: "PUBNOTEA", itemType: "Note", tags: ["_publish"], note: "<p>Shown</p>" },
	]);
	expect(sentFields()).toContain("attachmentsData");
});

it("looks up map labels under the same public filters and folder settings as cards", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.content.tags.hidden = ["private"];
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	const keys = ["VISIBLEA", "HIDDENAA"];
	service.search.mockResolvedValue(found([]));
	await getPublicItemsByKeys(keys);
	const cardQuery = service.search.mock.lastCall?.[0].query;
	await getPublicLabelsByKeys(keys);
	expect(service.search.mock.lastCall?.[0].query).toEqual(cardQuery);
	expect(new Set(sentFields())).toEqual(new Set(["key", "title", "date", "creators"]));
	vi.mocked(getCollections).mockRejectedValueOnce(new RuntimeCollectionConfigurationError(["MISSING1"]));
	await expect(getPublicLabelsByKeys([])).resolves.toEqual([]);
	await expect(getPublicLabelsByKeys(keys)).rejects.toThrow(RuntimeCollectionConfigurationError);
});

it("sends only label fields for visible map rows and keeps the original batch page count", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.content.tags.hidden = ["hidden"];
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	const label = { key: "VISIBLEA", title: "A paper", date: "May 2024", creators: [{ lastName: "Ali" }, { name: "Science Group" }] };
	service.search.mockResolvedValue(found([
		{ ...label, tags: ["keep"], deleted: 0, abstractNote: "Not a label", attachmentsData: [{ key: "FILEAAAA" }] },
		{ ...label, key: "DELETEDD", deleted: 1 },
		{ ...label, key: "HIDDENAA", tags: ["hidden"] },
	]));
	const response = await readBatch(new Request("http://localhost/api/items/batch", {
		method: "POST",
		body: JSON.stringify({ keys: [label.key, "DELETEDD", "HIDDENAA"], perPage: 3, view: "label" }),
	}) as never);
	expect(await response.json()).toEqual({ items: [label], page: 1, perPage: 3, total: 3, totalPages: 1 });
	// The index paginates before the batch route filters these two visibility fields.
	expect(new Set(sentFields())).toEqual(new Set(["key", "title", "date", "creators", "tags", "deleted"]));
});

it("removes hidden and deleted attachments from full batch results used by the assistant", async () => {
	const config = libraryConfigSchema.parse(maximalLibraryConfig);
	config.content.tags.hidden = ["hidden"];
	vi.mocked(getLibraryConfig).mockResolvedValue(config);
	service.search.mockResolvedValue(found([{
		key: "PUBAAAAA", title: "Published record", attachmentsData: [
			{ key: "VISIBLEA", deleted: 0, tags: [], PDFCoverPageImage: "public.png" },
			{ key: "HIDDENAA", deleted: 0, tags: ["hidden"], PDFCoverPageImage: "hidden.png" },
			{ key: "DELETEDD", deleted: 1, tags: [], PDFCoverPageImage: "deleted.png" },
		],
	}]));
	const response = await readBatch(new Request("http://localhost/api/items/batch", {
		method: "POST",
		body: JSON.stringify({ keys: ["PUBAAAAA"], view: "label", includeHeavyFields: true }),
	}) as never);
	const { items } = await response.json();
	expect(items[0].attachmentsData.map((attachment: { key: string }) => attachment.key)).toEqual(["VISIBLEA"]);
	expect(sentFields()).toEqual({ excludes: ["fullTextPDFs", "embedding", "embeddingHash", "embeddingModel", "topics", "topicAncestors"] });
});

it("never retrieves PDF full text or a record's vector, nor topics when the library has them off", async () => {
	vi.mocked(getLibraryConfig).mockResolvedValue(libraryConfigSchema.parse(maximalLibraryConfig));
	service.search.mockResolvedValue(found([]));
	await getPublicItems({}, { includeHeavyFields: true });
	expect(sentFields()).toEqual({ excludes: ["fullTextPDFs", "embedding", "embeddingHash", "embeddingModel", "topics", "topicAncestors"] });
});
