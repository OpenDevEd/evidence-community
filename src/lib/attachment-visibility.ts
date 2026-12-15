import type { ListAttachment } from "@/app/api/item/types";
import { isIdentifierAttachment } from "@/lib/publication/publication-display-adapter";
import { hasAnyTag, recordPublishTags, type PublicTagRules } from "@/lib/tags";
import { fileAccessOf, filesHiddenOn, licenceOpen, readFileAccess, readRecordLicence, utcDay } from "@/lib/licences";

type AttachmentVisibilityFields = {
	PDFCoverPageImage?: string | null;
	contentType?: string | null;
	linkMode?: string | null;
	url?: string | null;
	filename?: string | null;
	tags?: readonly string[] | null;
};

type ItemPageAttachmentFields = AttachmentVisibilityFields & {
	itemType?: string | null;
	note?: string | null;
	tags?: string[] | null;
};

/**
 * The record's own PDF: a stored one has a cover, a link has a URL only once its source publishes it. A supplement is
 * never its record's PDF, even a PDF: covers, the AI's reading and the PDF filter keep to the record's own.
 */
export function isVisiblePdfAttachment(
	attachment: AttachmentVisibilityFields,
) {
	return !isSupplement(attachment) && Boolean(
		attachment.PDFCoverPageImage ||
			(attachment.linkMode === "linked_url" &&
				attachment.contentType?.toLowerCase() === "application/pdf" &&
				/^https?:\/\//u.test(attachment.url ?? "")),
	);
}

/** The record's own PDF with a cover, which stands for it wherever its picture shows: never a supplement's. */
export function coveredPdf<T extends AttachmentVisibilityFields>(attachments: readonly T[] | null | undefined) {
	return attachments?.find((attachment) => attachment.PDFCoverPageImage && isVisiblePdfAttachment(attachment));
}

/** Readers see a PDF with a cover first, then the first linked PDF. */
export function frontPdf<T extends AttachmentVisibilityFields>(pdfs: readonly T[]) {
	return pdfs.find(pdf => pdf.PDFCoverPageImage) ?? pdfs[0];
}

/**
 * The tag that makes an attachment a supplement of its record: an Openscholar Report's supplements carry it when they
 * arrive (source-ingestion/openscholar/report-record.ts), and the admin's Supplementary material switch sets it on any
 * other attachment. A control manages it, never a tag chip, and readers never see it.
 */
export const SUPPLEMENT_TAG = "_r:supplement";

export const hasSupplementTag = (tags: readonly string[] | null | undefined) =>
	Boolean(tags?.some((tag) => tag.trim().toLowerCase() === SUPPLEMENT_TAG));

/**
 * A supplement of its record, listed under the record's own files once readers can get it: a file the community has
 * published, or a link. A stored file's name alone is no file: the community publishes only PDFs (a source's other
 * files stay with it), and a PDF only once it is published. The admin preview gives a staged file this site's own
 * path (item-preview.ts), so the preview groups it as its record will be once published.
 */
export function isSupplement(attachment: AttachmentVisibilityFields) {
	return hasSupplementTag(attachment.tags) && /^(?:https?:\/\/|\/(?!\/))/u.test(attachment.url ?? "");
}

/**
 * Whether readers could get this attachment as a supplement once its record is published: a link, or a PDF, which the
 * community publishes. Another kind of stored file stays in its source, so the admin offers no switch for it.
 */
export function canBeSupplement(attachment: Pick<AttachmentVisibilityFields, "linkMode" | "contentType">) {
	return attachment.linkMode === "linked_url" || attachment.contentType?.toLowerCase() === "application/pdf";
}

/** What a record's page lists under Attachments: the PDFs readers get, then its supplements. */
export function isListedAttachment(attachment: AttachmentVisibilityFields) {
	return isVisiblePdfAttachment(attachment) || isSupplement(attachment);
}

export function isPublishedNote(
	attachment: ItemPageAttachmentFields,
	publishTags: readonly string[],
) {
	return (
		attachment.itemType === "Note" &&
		Boolean(attachment.note) &&
		hasAnyTag(attachment.tags, publishTags)
	);
}

export function isPublishedLink(
	attachment: ItemPageAttachmentFields,
	publishTags: readonly string[],
) {
	return (
		attachment.linkMode === "linked_url" &&
		Boolean(attachment.url) &&
		hasAnyTag(attachment.tags, publishTags)
	);
}

/**
 * The attachments the public item page reads, with only the fields it reads.
 * List results carry these so the page drawn from a result card matches the
 * full record.
 */
export function itemPageAttachments(
	attachments: readonly ListAttachment[] | undefined,
	publishTags: readonly string[],
): ListAttachment[] | undefined {
	return attachments
		?.filter(
			(attachment) =>
				isVisiblePdfAttachment(attachment) ||
				isPublishedNote(attachment, publishTags) ||
				isPublishedLink(attachment, publishTags) ||
				isIdentifierAttachment(attachment) ||
				isSupplement(attachment),
		)
		.map((attachment) => ({
			key: attachment.key,
			parentItem: attachment.parentItem,
			itemType: attachment.itemType,
			linkMode: attachment.linkMode,
			title: attachment.title,
			filename: attachment.filename,
			url: attachment.url,
			contentType: attachment.contentType,
			tags: attachment.tags,
			PDFCoverPageImage: attachment.PDFCoverPageImage,
			PDFCoverPageWidth: attachment.PDFCoverPageWidth,
			PDFCoverPageHeight: attachment.PDFCoverPageHeight,
			note: isPublishedNote(attachment, publishTags) ? attachment.note : null,
		}));
}

export function hasVisiblePdfAttachment(
	item:
		| { attachmentsData?: AttachmentVisibilityFields[] | null }
		| null
		| undefined,
) {
	return Boolean(item?.attachmentsData?.some(isVisiblePdfAttachment));
}

type FilePolicy = { licence?: unknown; fileAccess?: unknown };

function accessFor(record: FilePolicy | null | undefined, licence = readRecordLicence(record?.licence)) {
	return fileAccessOf(licence, readFileAccess(record?.fileAccess));
}

/**
 * Whether a record's own files are kept from readers on `today`: its licence and who may get its files say private, or
 * an embargo whose day hasn't come. Read when a record is read, so an embargo ends on its day with nothing else done.
 */
export function filesHiddenFor(record: FilePolicy | null | undefined, today = utcDay()) {
	return filesHiddenOn(accessFor(record), today);
}

/**
 * Whether a record made here is open access: under a licence that lets anyone share it, with files readers can get on
 * `today`. Null for a record with no licence of its own, whose open access is looked up as before.
 */
export function ownOpenAccess(record: FilePolicy, today = utcDay()) {
	const licence = readRecordLicence(record.licence);
	if (!licence) return null;
	return licenceOpen(licence) && !filesHiddenOn(accessFor(record, licence), today);
}

/** A file the community stores for a record, as opposed to a link to one elsewhere: what a record's file access governs. */
const storedFile = (attachment: { itemType?: string | null; linkMode?: string | null }) => attachment.itemType?.toLowerCase() === "attachment" && attachment.linkMode !== "linked_url";

/** Whether readers may see this attachment as far as its record's file access goes: all but its stored files when hidden. */
export const shownFile = (attachment: { itemType?: string | null; linkMode?: string | null }, filesHidden: boolean) => !filesHidden || !storedFile(attachment);

type FileCandidate = AttachmentVisibilityFields & { deleted?: number | null; itemType?: string | null; note?: string | null };
type RecordWithFiles<T> = FilePolicy & { attachmentsData?: readonly T[] | null; sourceConnectionKey?: string | null };

/** The public file a card or a shelf may show, using the record page's precedence. */
export function publicFrontPdf<T extends FileCandidate>(record: RecordWithFiles<T>, rules: PublicTagRules) {
	return frontPdf(filterPublicAttachments(record, rules)?.filter(isVisiblePdfAttachment) ?? []);
}

/**
 * Remove non-public attachments before a record reaches readers or exports. A note or an ordinary link is public only
 * when it carries one of its record's publish tags (`needsPublishTag`); the rest are private working notes and links, so
 * they never leave the server. Published PDFs, identifier links and supplements always stay.
 */
export function filterPublicAttachments<T extends FileCandidate>(
	/** The record, whose licence and file access decide whether readers get its files (`filesHiddenFor`). */
	record: RecordWithFiles<T>,
	rules: PublicTagRules,
) {
	if (!record.attachmentsData?.length) return record.attachmentsData == null ? undefined : [];
	const publish = recordPublishTags(rules.publishBySource, record.sourceConnectionKey);
	const filesHidden = filesHiddenFor(record);
	return record.attachmentsData
		?.filter(attachment =>
			attachment.deleted === 0 &&
			shownFile(attachment, filesHidden) &&
			!hasAnyTag(attachment.tags, rules.hidden) &&
			(!needsPublishTag(attachment) || hasAnyTag(attachment.tags, publish)),
		)
		// Only published notes show their text; a note kept on a file is never shown.
		.map(attachment => attachment.itemType === "Note" || attachment.note == null ? attachment : { ...attachment, note: null });
}

/**
 * A note or an ordinary link, which readers get only with one of its record's publish tags. A stored file, a published
 * PDF link, an identifier and a supplement need none. The admin asks the same of an attachment as it is being edited.
 */
export function needsPublishTag(attachment: AttachmentVisibilityFields & { itemType?: string | null }) {
	if (attachment.itemType === "Note") return true;
	return attachment.linkMode === "linked_url" && !isVisiblePdfAttachment(attachment) && !isIdentifierAttachment(attachment) && !isSupplement(attachment);
}

/**
 * A PDF its record keeps from readers for now, which its page names in place of the file: the day an embargo opens
 * it, or null while only editors open it. Null when readers get the record's PDFs, or it has none they would see.
 */
export function heldPdf<T extends Parameters<typeof filterPublicAttachments>[0]>(record: T, rules: PublicTagRules, today = utcDay()): { until: string | null } | null {
	const access = accessFor(record);
	if (!filesHiddenOn(access, today)) return null;
	// The files readers would see were the record's open: the same rules, without its licence and access.
	const files = filterPublicAttachments({ ...record, licence: undefined, fileAccess: undefined }, rules);
	if (!files?.some((file) => storedFile(file) && isVisiblePdfAttachment(file))) return null;
	return { until: access.mode === "embargo" ? access.until : null };
}
