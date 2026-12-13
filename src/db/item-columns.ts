import { getTableColumns, sql } from "drizzle-orm";

import { item } from "./schema/tables/item";

export const itemColumns = getTableColumns(item);

/** Preserve the row shape without sending the PDF text back from PostgreSQL. */
export const itemMetadataColumns = { ...itemColumns, fullTextPDF: sql<null>`null` };
