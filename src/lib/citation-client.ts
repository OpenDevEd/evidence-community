import { itemToCitationData } from "./citation-data";
import { formatCitation } from "./citation-formatter";
import type { CitationData, CitationItem, CitationResponse, CitationStyle } from "./citation-formats";

type CitationCard = Pick<CitationItem, "key" | "revision" | "DOI" | "updatedAt">;
type CardRequest = readonly ["citations", CitationCard, string, string | undefined];

/** The popover and its preload share a key, including the revision of the published metadata. */
export function cardRequest(item: CitationItem, locale: string, libraryUrl?: string): CardRequest {
	const { key, revision, DOI, updatedAt } = item;
	return ["citations", { key, revision, DOI, updatedAt }, locale, libraryUrl];
}

export async function loadCardCitations([, source, locale]: CardRequest): Promise<CitationResponse> {
	const response = await fetch(`/api/item/${encodeURIComponent(source.key)}/citation`, { headers: { "Accept-Language": locale } });
	if (!response.ok) throw new Error("Citation request failed");
	return response.json();
}

export function citationRequest(item: CitationItem, complete: boolean, locale: string, libraryUrl?: string) {
	return {
		card: complete ? null : cardRequest(item, locale, libraryUrl),
		record: complete ? itemToCitationData(item) : null,
		locale,
		libraryUrl,
	};
}

type StyleRequest = readonly ["citation-style", CitationData, string, CitationStyle, string | undefined];

/** A compact card includes the standard styles. Only its extra styles need the local formatter. */
export function citationChoice(
	{ card, record, locale, libraryUrl }: ReturnType<typeof citationRequest>,
	format: CitationStyle | undefined,
	response?: CitationResponse,
) {
	const available = card ? response?.citations !== null : !!record;
	if (card && format && format.asset === undefined) {
		return { available, ready: response?.citations?.[format.id], request: null };
	}
	const data = record ?? response?.record;
	const request: StyleRequest | null = data && format ? ["citation-style", data, locale, format, libraryUrl] : null;
	return { available, ready: undefined, request };
}

export function loadSelectedCitation([, record, locale, style, libraryUrl]: StyleRequest) {
	return formatCitation(record, locale, style, libraryUrl);
}
