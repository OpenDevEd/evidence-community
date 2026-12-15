import { itemFileDraft } from "@opendeved/evidence-library-core";
import { eq, getTableColumns, sql } from "drizzle-orm";

import { notificationItem } from "./schema/notifications";
import { item } from "./schema/tables/item";

// A source's dateAdded can predate the community. Older records without a first-publication
// receipt use their local creation time. Match the precision of search documents and page cursors.
export const publicationReceipt = [notificationItem, eq(notificationItem.itemKey, item.key)] as const;
export const communityAddedAt = sql`date_trunc('milliseconds', coalesce(${notificationItem.firstPublishedAt}, ${item.createdAt}))`.mapWith(item.createdAt);

export const itemColumns = getTableColumns(item);

/** Preserve the row shape without sending the PDF text back from PostgreSQL. */
export const itemMetadataColumns = { ...itemColumns, fullTextPDF: sql<null>`null` };
export const fileDraftMetadataColumns = { ...getTableColumns(itemFileDraft), extractedText: sql<null>`null` };
