import {
	CITATION_FORMATS,
	type CitationData,
	type Citations,
	type CitationStyle,
	type FormattedCitation,
} from "./citation-formats";
import { loadCitationStyleAssets } from "./citation-styles";

/** A reader with the record can render just the selected style, with its own processor. */
export async function formatCitation(
	data: CitationData,
	language: string,
	selected: CitationStyle,
	libraryUrl?: string,
): Promise<FormattedCitation> {
	if (selected.id === "bibtex") {
		const { formatCitationExport } = await import("./citation-export");
		return { text: formatCitationExport(data, "bibtex", libraryUrl), html: null };
	}
	const [{ formatStyleCitation }, extra] = await Promise.all([
		import("./citation-csl"),
		selected.asset ? loadCitationStyleAssets(selected.asset) : undefined,
	]);
	return formatStyleCitation(data, language, selected, extra, libraryUrl);
}

/** Compact cards still get every standard style with the record in one API response. */
export async function formatCitations(
	data: CitationData,
	language: string,
	libraryUrl?: string,
): Promise<Citations> {
	const entries = await Promise.all(
		CITATION_FORMATS.map(async (format) => [
			format.id,
			await formatCitation(data, language, format, libraryUrl),
		] as const),
	);
	return Object.fromEntries(entries) as Citations;
}
