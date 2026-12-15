import type { LibraryServerConfig } from "@/config/library-config/schema";
import type { Database } from "@/db/database-schema";
import { item } from "@/db/schema/tables/item";
import { filterPublicAttachments } from "@/lib/attachment-visibility";
import { itemTags } from "@/lib/item-memberships";
import { projectedParentVisibility, publicItemVisibility } from "@/lib/public-item-visibility";
import { publicRecordTagRules } from "@/lib/tags";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

type Reader = Pick<Database, "select">;
const child = alias(item, "publicFile");
const filePolicy = {
	sourceConnectionKey: item.sourceConnectionKey, licence: item.licence, fileAccess: item.fileAccess,
};
const fileFields = {
	key: child.key, deleted: child.deleted, itemType: child.itemType, contentType: child.contentType,
	linkMode: child.linkMode, url: child.url, PDFCoverPageImage: child.PDFCoverPageImage,
	tags: itemTags(child.key),
};

export type CardFile = "cover" | "pdf";

/** Read just the candidate files in the parent's snapshot. Keep the list in key
 * order so the public page and its card choose the same front PDF. */
export function cardFiles(database: Reader, hiddenTags: readonly string[], file: CardFile) {
	const files = database.select({
		...fileFields,
		PDFCoverPageWidth: child.PDFCoverPageWidth, PDFCoverPageHeight: child.PDFCoverPageHeight,
	}).from(child).where(and(
		eq(child.parentItem, item.key),
		file === "pdf" ? and(isNull(item.parentItem), eq(sql`lower(${child.contentType})`, "application/pdf")) :
			and(isNull(item.PDFCoverPageImage), isNotNull(child.PDFCoverPageImage), publicItemVisibility(database, hiddenTags, child)),
	));
	return {
		...filePolicy,
		attachmentsData: sql<Awaited<typeof files> | null>`(select json_agg(f order by f."key") from (${files}) f)`,
	};
}

/** One snapshot of the record's file policy and the file being requested.
 * A missing or private file on a public record redirects back to that record. */
export async function readPublicDownload(
	database: Reader, key: string, attachmentKey: string, config: LibraryServerConfig,
) {
	const [row] = await database.select({
		key: item.key, ...filePolicy, tags: itemTags(item.key),
		file: { ...fileFields, title: child.title, filename: child.filename },
	}).from(item)
		.leftJoin(child, and(eq(child.parentItem, item.key), eq(child.key, attachmentKey)))
		.where(and(eq(item.key, key), projectedParentVisibility(database, [])))
		.prepare("public_download").execute();
	if (!row) return null;
	const rules = publicRecordTagRules(config, row.tags);
	if (!rules) return null;
	const attachmentsData = row.file ? [row.file] : [];
	return { key: row.key, attachmentsData: filterPublicAttachments({ ...row, attachmentsData }, rules) };
}
