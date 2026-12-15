import type { ListAttachment } from "@/app/api/item/types";
import { isIdentifierAttachment } from "@/lib/publication/publication-display-adapter";
import { hasAnyTag } from "@/lib/tags";

export type AttachmentVisibilityFields = {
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

/**
 * A note or an ordinary link, which readers get only with one of its record's publish tags. A stored file, a published
 * PDF link, an identifier and a supplement need none. The admin asks the same of an attachment as it is being edited.
 */
export function needsPublishTag(attachment: AttachmentVisibilityFields & { itemType?: string | null }) {
	if (attachment.itemType === "Note") return true;
	return attachment.linkMode === "linked_url" && !isVisiblePdfAttachment(attachment) && !isIdentifierAttachment(attachment) && !isSupplement(attachment);
}
