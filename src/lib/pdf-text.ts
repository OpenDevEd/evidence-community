// Native PDFs use **|| PAGE 3 ||**. Imported text can vary in case and spacing.
const pageMark = /\*\*\|\|\s*PAGE\s+(\d+)\s*\|\|\*\*/giu;
const mayHaveMarks = (text: string) => text.includes("**||");

export function withoutPdfPageMarks(text: string) {
	return (mayHaveMarks(text) ? text.replace(pageMark, "\n") : text).trim();
}

/** Keep page numbers even when full-text search is off. */
export function pdfPages(value: string | null, fullText: boolean) {
	if (!value?.trim()) return [];
	const pages: Array<{ page: number; text?: string }> = [];
	// Split only on the markers. The capture puts each page number just before
	// its text, with any preamble at index zero.
	const parts = mayHaveMarks(value) ? value.split(pageMark) : [];
	for (let i = 1; i < parts.length; i += 2) {
		const text = parts[i + 1].trim();
		if (!text) continue;
		const page = Number(parts[i]);
		pages.push(fullText ? { page, text } : { page });
	}
	// A document with no marked page of text counts as one page.
	if (!pages.length) pages.push(fullText ? { page: 1, text: value.trim() } : { page: 1 });
	return pages;
}
