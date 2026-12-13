/** An Added paper or a collection record known by its DOI, outside the OpenAlex scan. */
export const DOI_RECORD = "doi:";
export const doiRecordKey = (doi: string) => `${DOI_RECORD}${doi}`;

/**
 * The source record a report's PDF is, under its report's: the file stays on Openscholar, at an address that lasts.
 * Its key starts as a DOI record's does, so an OpenAlex scan leaves it alone as it leaves those; no DOI starts "pdf:",
 * so it is never read as one.
 */
export const PDF_RECORD = doiRecordKey("pdf:");
export const reportPdfRecordKey = (doi: string) => `${PDF_RECORD}${doi}`;
/**
 * The source record each of a report's supplements is, under its report's: a file that stays on Openscholar, or a link
 * elsewhere, opened where it is and never downloaded here, since a supplement can be far larger than a PDF. Its key
 * starts as a DOI record's does, for the same reason as a PDF's.
 */
export const SUPPLEMENT_RECORD = doiRecordKey("supplement:");
/** The start every supplement record of one report's key has. */
export const reportSupplementsPrefix = (doi: string) => `${SUPPLEMENT_RECORD}${doi}:`;
export const reportSupplementRecordKey = (doi: string, id: string) => `${reportSupplementsPrefix(doi)}${id}`;
