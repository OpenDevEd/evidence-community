import { describe, expect, it, vi } from "vitest";

import { pdfCoverInWorkers, pdfTextInWorkers, pdfWorkerCount, processPdfInWorkers } from "@/lib/admin/pdf-pool";
import { InvalidPdfError } from "@/lib/admin/pdf-processing";
import { createPdf } from "../helpers/file-storage";

describe("processPdfInWorkers", () => {
	it("reads more PDFs than there are workers and keeps each input intact", async () => {
		const length = pdfWorkerCount() + 2;
		const originals = await Promise.all(Array.from({ length }, (_, index) => createPdf(`Document ${index}`)));
		const pdfs = originals.map((pdf) => {
			const padded = new Uint8Array(pdf.length + 64).fill(0xff);
			padded.set(pdf, 32);
			return padded.subarray(32, 32 + pdf.length);
		});
		const read = await Promise.all(pdfs.map((pdf) => processPdfInWorkers(pdf)));
		read.forEach((pdf, index) => expect(pdf.text).toContain(`Document ${index}`));
		expect(read.every((pdf) => pdf.pageCount === 1 && pdf.coverWidth === 1600 && pdf.cover.byteLength > 0)).toBe(true);
		// The caller keeps its bytes.
		expect(pdfs).toEqual(originals);
	});

	it("gives the same cover and the same text when asked for one of them", async () => {
		const pdf = await createPdf("One document");
		const { cover, coverHeight, coverWidth, ...text } = await processPdfInWorkers(pdf);
		expect(await pdfTextInWorkers(pdf)).toEqual(text);
		expect(await pdfCoverInWorkers(pdf)).toEqual({ cover, coverHeight, coverWidth });
	});

	it("gives the same errors as reading in this thread", async () => {
		await expect(processPdfInWorkers(new TextEncoder().encode("not a pdf"))).rejects.toThrow(new InvalidPdfError("Choose a valid PDF file."));
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const broken = processPdfInWorkers(new TextEncoder().encode("%PDF-1.7 broken"));
		await expect(broken).rejects.toThrow(
			new InvalidPdfError("This PDF could not be processed. Try exporting it again or choose another file."),
		);
		// pdf.js's own error is kept and logged, as when reading in this thread.
		const cause = (await broken.catch((error: Error) => error.cause)) as Error;
		expect(cause.message).not.toBe("");
		expect(logged).toHaveBeenCalledWith("PDF processing failed", cause);
		logged.mockRestore();
	});
});
