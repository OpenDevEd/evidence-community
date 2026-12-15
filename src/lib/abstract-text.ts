import { singleLine } from "@/lib/whitespace";

/**
 * Abstracts are stored with Zotero's rich-text markup and HTML entities.
 * This turns one into a single clean paragraph for previews, search results,
 * and anything sent to a model.
 */
export function abstractPlainText(value: unknown): string {
	if (typeof value !== "string" || !value) return "";

	let text = value;
	if (text.includes("<")) text = text.replace(/<[^>]*>/g, " ");
	if (text.includes("&")) {
		text = text
			.replace(/&nbsp;/g, " ")
			.replace(/&amp;/g, "&")
			.replace(/&quot;/g, '"')
			.replace(/&#39;|&apos;/g, "'")
			.replace(/&lt;/g, "<")
			.replace(/&gt;/g, ">");
	}
	return singleLine(text);
}
