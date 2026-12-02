// An Openscholar Report's supplements become records of their own under its record (#949): linked, never hosted, and
// each one a record the source accepts, whatever Openscholar knew of its file.
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { itemUpsertSchema } from "@/lib/source-ingestion/batch-schema";
import { reportSourceItems } from "@/lib/source-ingestion/openscholar/report-record";
import type { LiveOpenscholarReport } from "@/lib/openscholar-service";

const report = {
	state: "live", key: "R100002", doi: "10.53832/r100002", version: "2026-12-02T08:00:00.000Z", title: "Rainwater tanks", subtitle: "", type: "report", language: "en", date: "2026-11-10",
	licence: "CC BY 4.0", abstract: "", authors: [], keywords: [], topics: [], series: "Openscholar Reports", pageUrl: "https://openscholar.test/papers/R100002", pdfUrl: null,
	supplements: [
		{ id: "s1", title: "Survey data", description: "", url: "https://openscholar.test/papers/R100002/supplements/s1", file: { name: " ", type: "", bytes: 500 } },
		{ id: "s2", title: "Code", description: "", url: "https://doi.org/10.5281/zenodo.42" },
	],
} satisfies LiveOpenscholarReport;

it("makes each supplement a linked record the source takes, with no type or name where Openscholar knew none", () => {
	const [, ...supplements] = reportSourceItems(report, "doi:10.53832/r100002").map((record) => itemUpsertSchema.parse(record));
	expect(supplements.map((record) => [record.sourceRecordKey, record.parentSourceRecordKey, record.file?.linkMode, record.file?.contentType, record.file?.filename])).toEqual([
		["doi:supplement:10.53832/r100002:s1", "doi:10.53832/r100002", "linked_url", null, null],
		["doi:supplement:10.53832/r100002:s2", "doi:10.53832/r100002", "linked_url", null, null],
	]);
});
