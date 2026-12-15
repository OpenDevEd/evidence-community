import { frontPdf, isVisiblePdfAttachment, needsPublishTag, type AttachmentVisibilityFields } from "@/lib/attachment-visibility";
import { fileAccessOf, filesHiddenOn, licenceOpen, readFileAccess, readRecordLicence, utcDay } from "@/lib/licences";
import { hasAnyTag, recordPublishTags, type PublicTagRules } from "@/lib/tags";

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
