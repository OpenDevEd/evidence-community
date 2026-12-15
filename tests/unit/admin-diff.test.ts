import { describe, expect, it } from "vitest";

import {
	computeAdminDraftDiff,
	EMPTY_ADMIN_DRAFT_DIFF,
} from "@/components/admin/admin-diff";
import {
	editablePayloadFromDetail,
	editedAttachment,
	type AdminSchemaDefinition,
} from "@/components/admin/admin-schema";
import { documentAttachment } from "@/components/admin/admin-pdf";
import { canBeSupplement, needsPublishTag, SUPPLEMENT_TAG } from "@/lib/attachment-visibility";
import { DOI_ATTACHMENT_TAG } from "@/lib/publication/bibliographic-doi";
import type { AdminItemDetail } from "@/lib/admin/types";

const definition: AdminSchemaDefinition = {
	creatorTypes: [{ creatorType: "author", primary: true }],
	fields: [
		{ field: "title" },
		{ field: "language" },
		{ field: "abstractNote" },
	],
	itemType: "book",
};

function detail(overrides: Partial<AdminItemDetail> = {}): AdminItemDetail {
	return {
		sourceFields: [], importedTopics: [], importChecks: null, withdrawn: false,
		openalexId: null,
		addedPaper: false,
		kind: "created",
		importMethod: null,
		attachments: [],
		collectionKeys: ["CURRENT"],
		creators: [],
		date: null,
		draft: {
			baseRevision: 1,
			createdAt: "2026-01-01T00:00:00.000Z",
			draftRevision: 1,
			generation: "c8df1386-3420-4f12-8c20-7fb1c31ae0ad",
			itemKey: "BOOK0001",
			patch: {},
			payload: {},
			sourceConnectionKey: "native",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
		editable: true,
		fileDraft: null,
		filePublication: null,
		fileRemovalPending: false,
		openAccessFromSources: null,
		readingStudyType: null,
		links: {
			fromSources: [],
			citedBy: [],
			keys: { cites: [], related: [] },
			publishedKeys: { cites: [], related: [] },
			targets: [],
		},
		fileState: "none",
		itemType: "book",
		key: "BOOK0001",
		parentItem: null,
		parentState: null,
		published: {
			abstractNote: null,
			creators: [],
			itemType: "book",
			language: "English",
			title: "Published title",
		},
		publishedCollectionKeys: ["PUBLISHED"],
		publishedTags: ["evidence"],
		revision: 1,
		sourceConnectionKey: "native",
		sourceFileUrl: null,
		sourcePdf: null,
		sourcePdfChangePending: false,
		fileKind: { linkMode: null, contentType: null },
		parentSourceConnectionKey: null,
		state: "edited",
		tags: ["draft"],
		title: "Draft title",
		updatedAt: "2026-01-01T00:00:00.000Z",
		writeback: {
			available: [],
			originSourceKey: null,
			selected: [],
		},
		...overrides,
	};
}

describe("computeAdminDraftDiff", () => {
	it.each([["KE", "UG"], []])(
		"preserves published manual countries in the editor and duplicate payload: %j",
		(...countries) => {
			const payload = editablePayloadFromDetail(
				detail({
					draft: null,
					published: { itemType: "book", countryFocus: countries },
				}),
				[definition],
			);
			expect(payload.countryFocus).toEqual(countries);
		},
	);
	it("shows a published record's topics in the editor and duplicate payload", () => {
		const payload = editablePayloadFromDetail(
			detail({
				draft: null,
				published: { itemType: "book", topics: ["T14414"] },
			}),
			[definition],
		);
		expect(payload.topics).toEqual(["T14414"]);
	});
	it("compares the item-specific language field and treats empty values equally", () => {
		const result = computeAdminDraftDiff(
			detail(),
			{
				abstractNote: "",
				collections: ["CURRENT"],
				creators: [],
				itemType: "Book",
				language: "French",
				tags: ["draft"],
				title: "Published title",
			},
			definition,
		);

		expect(result.itemType).toBeNull();
		expect(result.fields).toEqual({ language: "English" });
		expect(result.tags).toEqual(["evidence"]);
		expect(result.collections).toEqual(["PUBLISHED"]);
	});

	it("normalizes creator whitespace and unordered tag and collection sets", () => {
		const originalCreators = [
			{
				creatorType: "author",
				firstName: "Ada",
				lastName: "Lovelace",
			},
		];
		const result = computeAdminDraftDiff(
			detail({
				published: {
					creators: originalCreators,
					itemType: "book",
					title: "Published title",
				},
				publishedCollectionKeys: ["B", "A"],
				publishedTags: ["two", "one"],
			}),
			{
				collections: ["A", "B"],
				creators: [
					{
						creatorType: "author",
						firstName: " Ada ",
						lastName: "Lovelace",
					},
				],
				itemType: "book",
				tags: ["one", "two"],
				title: "Published title",
			},
			definition,
		);

		expect(result.creators).toBeNull();
		expect(result.tags).toBeNull();
		expect(result.collections).toBeNull();
	});

	it("returns the published collection, creator, and tag values for reverting", () => {
		const originalCreators = [{ creatorType: "author", name: "OpenDevEd" }];
		const result = computeAdminDraftDiff(
			detail({
				published: {
					creators: originalCreators,
					itemType: "book",
					title: "Published title",
				},
			}),
			{
				collections: [],
				creators: [],
				itemType: "report",
				tags: [],
				title: "Draft title",
			},
			definition,
		);

		expect(result.itemType).toBe("book");
		expect(result.fields.title).toBe("Published title");
		expect(result.creators).toEqual(originalCreators);
		expect(result.tags).toEqual(["evidence"]);
		expect(result.collections).toEqual(["PUBLISHED"]);
	});

	it("does not mark an unpublished draft because every value is new", () => {
		expect(
			computeAdminDraftDiff(
				detail({
					published: null,
					publishedCollectionKeys: [],
					publishedTags: [],
				}),
				{ itemType: "book", title: "New book" },
				definition,
			),
		).toEqual(EMPTY_ADMIN_DRAFT_DIFF);
	});

	it("reports link changes against the published link keys and ignores order", () => {
		const base = detail({
			links: {
				fromSources: [],
				citedBy: [],
				keys: { cites: ["AAAA2345"], related: [] },
				publishedKeys: { cites: ["AAAA2345"], related: ["BBBB2345"] },
				targets: [],
			},
		});
		const payload = {
			collections: ["CURRENT"],
			creators: [],
			itemType: "book",
			language: "English",
			tags: ["evidence"],
			title: "Published title",
		};
		expect(
			computeAdminDraftDiff(
				base,
				{ ...payload, links: { cites: ["AAAA2345"], related: ["BBBB2345"] } },
				definition,
			).links,
		).toBeNull();
		expect(
			computeAdminDraftDiff(
				base,
				{ ...payload, links: { related: ["BBBB2345"], cites: ["AAAA2345"] } },
				definition,
			).links,
		).toBeNull();
		expect(
			computeAdminDraftDiff(
				base,
				{ ...payload, links: { cites: [], related: ["BBBB2345", "CCCC2345"] } },
				definition,
			).links,
		).toEqual({ cites: ["AAAA2345"], related: ["BBBB2345"] });
		expect(computeAdminDraftDiff(base, payload, definition).links).toBeNull();
	});
});

it("recognizes a profile association change even when the bibliographic author is unchanged", () => {
	const creators = [{creatorType: "author", firstName: "Caitlin", lastName: "Mills"}];
	const record = detail({published: {creators}});
	expect(computeAdminDraftDiff(record, {creators: [{...creators[0], authorProfileId: "profile-id"}]}, definition).creators).toEqual(creators);
});

describe("an attachment as the admin edits it", () => {
	const attachmentSchema: AdminSchemaDefinition = {
		creatorTypes: [],
		fields: [{ field: "title" }, { field: "accessDate" }, { field: "url" }],
		itemType: "attachment",
	};
	const link = {
		fileKind: { linkMode: "linked_url", contentType: "text/html" },
		published: { itemType: "attachment", title: "Data", url: "https://example.org/data" },
	};
	function opened(overrides: Partial<AdminItemDetail>) {
		const shown = detail({ draft: null, itemType: "Attachment", parentItem: "RECORD01", published: { itemType: "attachment", title: "File" }, tags: [], ...overrides });
		return editedAttachment(shown, editablePayloadFromDetail(shown, [attachmentSchema]));
	}

	it("offers the supplement switch for a PDF or a link, from what the attachment holds rather than its form", () => {
		expect(canBeSupplement(opened({ fileKind: { linkMode: "linked_url", contentType: "application/pdf" } }))).toBe(true);
		expect(canBeSupplement(opened({ fileKind: { linkMode: "imported_url", contentType: "application/pdf" } }))).toBe(true);
		expect(canBeSupplement(opened(link))).toBe(true);
		expect(canBeSupplement(opened({ fileKind: { linkMode: "imported_file", contentType: "text/csv" } }))).toBe(false);
		// A new attachment's upload is a PDF before anything is published; a removal leaves nothing to offer.
		const staged = { actualSha256: null, actualSizeBytes: null, coverHeight: null, coverWidth: null, expectedSha256: "a".repeat(64), expectedSizeBytes: 10, filename: "data.pdf", itemKey: "SUPP0001", pageCount: null, readyAt: null, updatedAt: "2026-12-15T00:00:00.000Z", uploadRevision: 1 };
		expect(canBeSupplement(opened({ published: null, fileDraft: staged }))).toBe(true);
		expect(canBeSupplement(opened({ fileKind: { linkMode: "imported_file", contentType: "application/pdf" }, fileRemovalPending: true }))).toBe(false);
	});

	it("asks a plain link for a publish tag, as readers' filter does, but not a supplement or an identifier", () => {
		expect(needsPublishTag(opened(link))).toBe(true);
		expect(needsPublishTag(opened({ ...link, tags: [DOI_ATTACHMENT_TAG] }))).toBe(false);
		expect(needsPublishTag(opened({ fileKind: { linkMode: "imported_file", contentType: "application/pdf" } }))).toBe(false);
		// The working draft's switch decides, before it is published.
		const marked = { ...detail().draft!, payload: { itemType: "attachment", title: "Data", url: "https://example.org/data", tags: [SUPPLEMENT_TAG] } };
		expect(needsPublishTag(opened({ ...link, draft: marked }))).toBe(false);
		// A supplement readers can't open, with no address, is listed as no supplement, so the link's rule still holds.
		expect(needsPublishTag(opened({ ...link, draft: { ...marked, payload: { ...marked.payload, url: "" } } }))).toBe(true);
	});

	it("never takes a supplement for its record's own PDF", () => {
		const filePublication = { coverPublicUrl: "https://files.test/cover.png", filename: "data.pdf", itemKey: "SUPP0001", pageCount: 2, publicUrl: "https://files.test/data.pdf", publishedAt: "2026-12-15T00:00:00.000Z", sha256: "a".repeat(64), sizeBytes: 10, uploadRevision: 1 };
		const supplement = { ...detail({ key: "SUPP0001", itemType: "Attachment", sourceConnectionKey: "native", filePublication }), parentItem: "RECORD01", supplement: true };
		const record = detail({ key: "RECORD01", sourceConnectionKey: "native", attachments: [supplement] });
		expect(documentAttachment(record)).toBeUndefined();
		expect(documentAttachment(record, true)).toBeUndefined();
		expect(documentAttachment({ ...record, attachments: [{ ...supplement, supplement: false }] }, true)?.key).toBe("SUPP0001");
	});
});
