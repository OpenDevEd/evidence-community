import { expect, it } from "vitest";
import { coveredPdf, isListedAttachment, isSupplement, isVisiblePdfAttachment, itemPageAttachments, SUPPLEMENT_TAG } from "@/lib/attachment-visibility";
import { filesHiddenFor, filterPublicAttachments, heldPdf } from "@/lib/public-attachments";

const pdfLink = {
	linkMode: "linked_url",
	contentType: "application/pdf",
	url: "https://journal.example/paper.pdf",
};

it("shows a PDF with a cover or a published PDF link", () => {
	expect(isVisiblePdfAttachment({ PDFCoverPageImage: "https://files.example/cover.png" })).toBe(true);
	expect(isVisiblePdfAttachment(pdfLink)).toBe(true);
	expect(isVisiblePdfAttachment({ ...pdfLink, contentType: "application/PDF" })).toBe(true);
});

it("hides coverless files, unpublished links and links to other content", () => {
	// Sources clear the URL of an attachment they have not published.
	expect(isVisiblePdfAttachment({ ...pdfLink, url: null })).toBe(false);
	expect(isVisiblePdfAttachment({ ...pdfLink, contentType: "text/html" })).toBe(false);
	expect(isVisiblePdfAttachment({ ...pdfLink, linkMode: "imported_url" })).toBe(false);
	expect(isVisiblePdfAttachment({ ...pdfLink, url: "file:///paper.pdf" })).toBe(false);
});

it("keeps a record's own files from readers while it keeps them private, and its links to files elsewhere", () => {
	const stored = { key: "PDF00001", deleted: 0, itemType: "Attachment", linkMode: "imported_file", PDFCoverPageImage: "https://files.example/cover.png", tags: [] };
	const link = { key: "LINK0001", deleted: 0, itemType: "Attachment", ...pdfLink, tags: [] };
	const rules = { hidden: [], publishBySource: {} };
	const record = { licence: { kind: "zenodo", id: "cc-by-4.0" }, fileAccess: { mode: "private" } };
	expect(filesHiddenFor(record, "2026-11-19")).toBe(true);
	expect(filterPublicAttachments({ ...record, attachmentsData: [stored, link], sourceConnectionKey: "native" }, rules)?.map(({ key }) => key)).toEqual(["LINK0001"]);
	// An embargoed record's files show from their day, read when the record is read.
	const embargoed = { ...record, fileAccess: { mode: "embargo", until: "2027-06-01" } };
	expect(filesHiddenFor(embargoed, "2027-05-31")).toBe(true);
	expect(filesHiddenFor(embargoed, "2027-06-01")).toBe(false);
	// A record from elsewhere, with no licence of its own, keeps its files as before.
	expect(filesHiddenFor({}, "2026-11-19")).toBe(false);
});

it("shows a report's supplements, links of any kind of file, by their tag, and no other untagged link (#949)", () => {
	const supplement = { key: "SUPP0001", parentItem: "REPORT01", deleted: 0, itemType: "Attachment", linkMode: "linked_url", contentType: "text/csv", url: "https://openscholar.test/papers/R100002/supplements/s1", tags: [SUPPLEMENT_TAG] };
	const untagged = { ...supplement, key: "LINK0002", tags: [] };
	const rules = { hidden: [], publishBySource: {} };
	expect(filterPublicAttachments({ attachmentsData: [supplement, untagged], sourceConnectionKey: "openscholar-c1" }, rules)?.map(({ key }) => key)).toEqual(["SUPP0001"]);
	expect(itemPageAttachments([supplement, untagged] as never, [])?.map(({ key }) => key)).toEqual(["SUPP0001"]);
	// The tag says what it is, but only a link to a web address shows.
	expect(filterPublicAttachments({ attachmentsData: [{ ...supplement, url: "file:///survey.csv" }], sourceConnectionKey: "openscholar-c1" }, rules)).toEqual([]);
});

// The QA of 3 December found a report's search cover opening its PDF supplement, listed before the report's own PDF.
it("never takes a report's PDF supplement for its record's PDF, and still lists it", () => {
	const supplement = { ...pdfLink, url: "https://openscholar.test/papers/R100002/supplements/s1", tags: [SUPPLEMENT_TAG] };
	expect(isVisiblePdfAttachment(supplement)).toBe(false);
	expect(isListedAttachment(supplement)).toBe(true);
	expect(isVisiblePdfAttachment({ ...pdfLink, tags: [] })).toBe(true);
});

// An editor marks any attachment as a supplement in the admin, a file the community keeps as well as a link.
it("lists a kept file an editor marked as a supplement under its record's own, never as its PDF, and keeps it private with them", () => {
	const marked = { key: "SUPP0002", deleted: 0, itemType: "Attachment", linkMode: "imported_file", filename: "translation.pdf", url: "https://files.example/translation.pdf", PDFCoverPageImage: "https://files.example/cover.png", tags: [SUPPLEMENT_TAG] };
	expect(isVisiblePdfAttachment(marked)).toBe(false);
	expect(isListedAttachment(marked)).toBe(true);
	// Its cover never stands for the record, wherever the record's picture shows.
	const own = { ...marked, key: "PDF00002", tags: [], PDFCoverPageImage: "https://files.example/own.png" };
	expect(coveredPdf([marked, own])?.key).toBe("PDF00002");
	expect(coveredPdf([marked])).toBeUndefined();
	// A file the community never published lists nothing: a name is no file readers can get (#1039 review).
	expect(isListedAttachment({ ...marked, url: null, PDFCoverPageImage: null })).toBe(false);
	expect(isListedAttachment({ linkMode: "imported_file", contentType: "text/csv", filename: "data.csv", url: null, tags: [SUPPLEMENT_TAG] })).toBe(false);
	// The admin preview shows a staged file at this site's own path: it groups there as it will once published (#1039 review).
	const staged = { ...marked, url: "/api/admin/items/SUPP0002/file/pdf?revision=1", PDFCoverPageImage: "/api/admin/items/SUPP0002/file/cover?revision=1" };
	expect(isSupplement(staged)).toBe(true);
	expect(isVisiblePdfAttachment(staged)).toBe(false);
	expect(coveredPdf([staged, own])?.key).toBe("PDF00002");
	// Another host's address written without its scheme is no file here.
	expect(isSupplement({ ...marked, url: "//files.example/translation.pdf" })).toBe(false);
	const rules = { hidden: [], publishBySource: {} };
	const record = { licence: { kind: "zenodo", id: "cc-by-4.0" }, attachmentsData: [marked], sourceConnectionKey: "native" };
	expect(filterPublicAttachments({ ...record, fileAccess: { mode: "private" } }, rules)).toEqual([]);
	expect(filterPublicAttachments({ ...record, fileAccess: { mode: "open" } }, rules)?.map(({ key }) => key)).toEqual(["SUPP0002"]);
});

// The QA of 20 November found an embargoed record's page silent about its PDF: nothing said there was one, or when it opens.
it("names a PDF its record keeps from readers, and the day an embargo opens it", () => {
	const stored = { key: "PDF00001", deleted: 0, itemType: "Attachment", linkMode: "imported_file", PDFCoverPageImage: "https://files.example/cover.png", tags: [] };
	const rules = { hidden: [], publishBySource: {} };
	const record = { licence: { kind: "zenodo", id: "cc-by-4.0" }, attachmentsData: [stored], sourceConnectionKey: "native" };
	expect(heldPdf({ ...record, fileAccess: { mode: "private" } }, rules, "2026-11-20")).toEqual({ until: null });
	expect(heldPdf({ ...record, fileAccess: { mode: "embargo", until: "2027-06-01" } }, rules, "2026-11-20")).toEqual({ until: "2027-06-01" });
	// Open, an ended embargo, no PDF, or a PDF hidden by tag: nothing held to name.
	expect(heldPdf({ ...record, fileAccess: { mode: "open" } }, rules, "2026-11-20")).toBeNull();
	expect(heldPdf({ ...record, fileAccess: { mode: "embargo", until: "2027-06-01" } }, rules, "2027-06-01")).toBeNull();
	expect(heldPdf({ ...record, attachmentsData: [], fileAccess: { mode: "private" } }, rules, "2026-11-20")).toBeNull();
	expect(heldPdf({ ...record, attachmentsData: [{ ...stored, tags: ["hide"] }], fileAccess: { mode: "private" } }, { ...rules, hidden: ["hide"] }, "2026-11-20")).toBeNull();
});
