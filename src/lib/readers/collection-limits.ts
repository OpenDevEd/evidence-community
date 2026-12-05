// How long a reader's collection name and description may be: the columns' widths, and what the forms allow. Kept
// apart from the tables (src/db/schema/tables/reader.ts) so a form in the browser doesn't load the database library
// to read a number.
export const READER_COLLECTION_NAME_LIMIT = 24;
export const READER_COLLECTION_DESCRIPTION_LIMIT = 200;
