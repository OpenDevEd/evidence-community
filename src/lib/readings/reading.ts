import { eq } from "drizzle-orm";
import type { Database } from "@/db/database-schema";
import { itemReading } from "@/db/schema/readings";
import { item } from "@/db/schema/tables/item";
import { contentHashOf, readingText } from "./reading-text";
import type { StudyReading, StudyTypeKey } from "./study-types";

export const studyReadingColumns = {
	studyType: itemReading.studyType,
	typeConfidence: itemReading.typeConfidence,
	typedBy: itemReading.typedBy,
	input: itemReading.input,
	contentHash: itemReading.contentHash,
};

type ReadingRow = Pick<typeof itemReading.$inferSelect, keyof typeof studyReadingColumns>;
type RecordText = Pick<typeof item.$inferSelect, "title" | "abstractNote"> & { studyType?: StudyTypeKey | null };

/** An editor's correction wins. Otherwise use a reading only if it was made from the record's current text. */
export function studyReadingOf(record: RecordText, row: ReadingRow | null): StudyReading | null {
	if (record.studyType) return { type: record.studyType, by: "editor" };
	if (!row || row.contentHash !== contentHashOf(readingText(record.title, record.abstractNote))) return null;
	return { type: row.studyType, confidence: row.typeConfidence, by: row.typedBy, input: row.input };
}

/**
 * What the reading found for a record, whatever an editor chose; null before it is read, and while its reading is of
 * text the record no longer has, as readers see it.
 */
export async function readStudyReading(db: Pick<Database, "select">, itemKey: string) {
	// Leave the editor's choice out of text so the inspector can show what the reading itself found.
	const [row] = await db
		.select({ text: { title: item.title, abstractNote: item.abstractNote }, reading: studyReadingColumns })
		.from(itemReading)
		.innerJoin(item, eq(item.key, itemReading.itemKey))
		.where(eq(itemReading.itemKey, itemKey))
		.limit(1);
	return row ? studyReadingOf(row.text, row.reading) : null;
}
