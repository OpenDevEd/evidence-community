import { escapeHtml } from "@/lib/escape-html";
import { buildSiteUrl } from "@/lib/site-url";
import assets from "./citation-assets/csl.json";
// Our generated CSL is already JSON. Only the full citeproc build needs an XML parser.
import { CSL } from "citeproc-ts/core";
import { copyCitationStyle, type CitationUse } from "./citation-numbering";
import type { CitationData, CitationStyle, FormattedCitation } from "./citation-formats";
import type { CitationStyleAssets } from "./citation-styles";

const localeAssets: Record<string, unknown> = assets.locales;
const locales: Record<string, string> = {
	en: "en-GB",
	de: "de-DE",
	fr: "fr-FR",
	hi: "hi-IN",
	pt: "pt-PT",
	zh: "zh-CN",
	cn: "zh-CN",
	ja: "ja-JP",
};

export function cslStyle(selected: CitationStyle, extra?: CitationStyleAssets) {
	return selected.asset === undefined
		? selected.style && assets.styles[selected.style]
		: extra?.styles[selected.id];
}

export function formatStyleCitation(
	data: CitationData,
	language: string,
	selected: CitationStyle,
	extra?: CitationStyleAssets,
	libraryUrl?: string,
): FormattedCitation {
	const style = cslStyle(selected, extra);
	if (!style) throw new Error("Citation style not found");
	return renderEntries(
		[data],
		locales[language] ?? language,
		style,
		extra ? { ...localeAssets, ...extra.locales } : localeAssets,
		extra ? "unnumbered" : "card",
		() => libraryUrl,
	);
}

function withLibraryUrl(
	citation: FormattedCitation,
	libraryUrl?: string,
): FormattedCitation {
	const { text, html } = citation;
	if (!libraryUrl || text.includes(libraryUrl)) return citation;
	const separator = text.endsWith(".") ? "" : ".";
	const link = escapeHtml(libraryUrl);
	const suffix = `${separator} Available at <a href="${link}">${link}</a>.`;
	return {
		text: `${text}${separator} Available at ${libraryUrl}.`,
		html: html?.endsWith("</div>")
			? html.replace(/<\/div>$/, () => `${suffix}</div>`)
			: (html ?? "") + suffix,
	};
}

function renderEntries(
	data: readonly CitationData[],
	locale: string,
	style: unknown,
	availableLocales: Record<string, unknown>,
	use: CitationUse,
	urlForItem: (id: string) => string | undefined,
): FormattedCitation {
	if (!data.length) return { text: "", html: "" };
	const records = new Map(data.map((record) => [record.id, record]));
	const engine = new CSL.Engine(
		{
			// citeproc copies each record before it normalizes fields.
			retrieveItem: (id) => records.get(id)!,
			retrieveLocale: (requested) =>
				availableLocales[locales[requested] ?? requested] ??
				assets.locales["en-US"],
		},
		copyCitationStyle(style, use),
		locale,
	);
	engine.opt.development_extensions.wrap_url_and_doi = true;
	engine.updateItems(data.map((record) => record.id));
	engine.setOutputFormat("text");
	const bibliography = engine.makeBibliography();
	// Note-only styles define a full citation without a bibliography.
	const plain = bibliography
		? bibliography[1]
		: data.map((record) => engine.makeCitationCluster([{ id: record.id }]));
	const ids = bibliography
		? bibliography[0].entry_ids.map((entry) => String(entry[0]))
		: data.map((record) => record.id);
	engine.setOutputFormat("html");
	const richBibliography = engine.makeBibliography();
	const rich = richBibliography
		? richBibliography[1]
		: data.map((record) => engine.makeCitationCluster([{ id: record.id }]));
	const entries = plain.map((entry, index) => {
		if (!entry.trim()) throw new Error("Citation formatting failed");
		return withLibraryUrl(
			{ text: entry.trim(), html: rich[index].trim() },
			urlForItem(ids[index]),
		);
	});
	return {
		text: entries.map((entry) => entry.text).join("\n\n"),
		html: entries.map((entry) => entry.html).join("\n"),
	};
}

/** One processor assigns numbers, sorting and disambiguation across the entire bibliography. */
export function formatBibliography(
	data: readonly CitationData[],
	language: string,
	style: unknown,
	extraLocales: Record<string, unknown>,
	numbered: boolean,
	libraryBaseUrl?: string,
): FormattedCitation {
	return renderEntries(
		data,
		locales[language] ?? language,
		style,
		{ ...localeAssets, ...extraLocales },
		numbered ? "numbered" : "unnumbered",
		(id) =>
			libraryBaseUrl
				? buildSiteUrl(`/lib/${id}`, libraryBaseUrl)
				: undefined,
	);
}
