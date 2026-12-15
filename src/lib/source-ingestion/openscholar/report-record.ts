import { importPayloadFromZoteroItem } from "@/lib/admin/item-import-service";
import { reportZoteroItem } from "@/lib/openscholar-report";
import type { LiveOpenscholarReport } from "@/lib/openscholar-service";
import { REPORT_SUPPLEMENT_TAG } from "@/lib/attachment-visibility";

import type { JsonValue } from "../batch-schema";
import { reportPdfRecordKey, reportSupplementRecordKey } from "./record-keys";

/** A live report as a record's payload, as a DOI lookup's item becomes one. */
export const reportPayload = (report: LiveOpenscholarReport) => importPayloadFromZoteroItem(reportZoteroItem(report));

/**
 * A report's record and its PDF as a source writes them: the record under `recordKey`, the PDF linked from
 * Openscholar. `version` is when the report's details were last set, so a corrected report replaces the one held.
 */
export function reportSourceItems(report: LiveOpenscholarReport, recordKey: string, includeFiles = true) {
	const { collections: _collections, parentItem: _parentItem, ...payload } = reportPayload(report) as Record<string, JsonValue>;
	const modifiedAt = new Date(report.version);
	const record = {
		operation: "upsert" as const,
		sourceRecordKey: recordKey,
		remoteVersion: report.version,
		raw: { ...report } as Record<string, JsonValue>,
		metadata: payload,
		sourceDates: Number.isNaN(modifiedAt.getTime()) ? null : { addedAt: null, modifiedAt },
	};
	if (!includeFiles) return [record];
	// Each supplement, linked from where it is kept.
	const supplements = (report.supplements ?? []).map((supplement) => ({
		operation: "upsert" as const,
		sourceRecordKey: reportSupplementRecordKey(report.doi, supplement.id),
		remoteVersion: report.version,
		raw: { openscholarReport: report.key, doi: report.doi, supplement: supplement.id, url: supplement.url },
		// Tagged so the record's page shows it as the report's (attachment-visibility.ts `isReportSupplement`).
		metadata: { itemType: "Attachment", title: supplement.title, url: supplement.url, tags: [REPORT_SUPPLEMENT_TAG] },
		parentSourceRecordKey: recordKey,
		// A type or name Openscholar doesn't know is none, never an empty one.
		file: { url: supplement.url, contentType: supplement.file?.type.trim() || null, filename: supplement.file?.name.trim() || null, linkMode: "linked_url" },
	}));
	if (!report.pdfUrl) return [record, ...supplements];
	const filename = report.pdfFilename ?? `${report.key}.pdf`;
	return [
		record,
		...supplements,
		{
			operation: "upsert" as const,
			sourceRecordKey: reportPdfRecordKey(report.doi),
			remoteVersion: report.version,
			raw: { openscholarReport: report.key, doi: report.doi, url: report.pdfUrl },
			metadata: { itemType: "Attachment", title: filename, url: report.pdfUrl, tags: [] },
			parentSourceRecordKey: recordKey,
			file: { url: report.pdfUrl, contentType: "application/pdf", filename, linkMode: "linked_url" },
		},
	];
}
