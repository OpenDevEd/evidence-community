import { CITATION_FORMATS, type CitationStyle } from "./citation-formats";

let catalog: readonly CitationStyle[] | undefined;

export async function loadCitationStyles(): Promise<readonly CitationStyle[]> {
	if (catalog) return catalog;
	const { default: styles } = await import("./citation-assets/catalog.json");
	return catalog ??= [...CITATION_FORMATS, ...styles];
}

function searchable(text: string) {
	return text.toLocaleLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
}

// The catalog is immutable. Fold accents and case once per style, across keystrokes and pickers.
const labels = new WeakMap<CitationStyle, string>();

export function searchCitationStyles(
	styles: readonly CitationStyle[],
	query: string,
): CitationStyle[] {
	const words = searchable(query.trim()).split(/\s+/).filter(Boolean);
	if (!words.length) return [...styles];
	return styles.filter((style) => {
		let text = labels.get(style);
		if (text === undefined) {
			text = searchable(`${style.label} ${style.id}`);
			labels.set(style, text);
		}
		return words.every((word) => text.includes(word));
	});
}

export type CitationStyleAssets = {
	styles: Record<string, unknown>;
	locales: Record<string, unknown>;
};
const downloads = new Map<string, Promise<CitationStyleAssets>>();

/** Failed downloads are evicted so the visible retry action makes a new attempt. */
export function loadCitationStyleAssets(
	asset: string,
): Promise<CitationStyleAssets> {
	const cached = downloads.get(asset);
	if (cached) return cached;
	const pending = fetch(asset, { cache: "force-cache" })
		.then(async (response) => {
			if (!response.ok || !response.body)
				throw new Error("Citation style download failed");
			return new Response(
				response.body.pipeThrough(new DecompressionStream("gzip")),
			).json() as Promise<CitationStyleAssets>;
		})
		.catch((error) => {
			downloads.delete(asset);
			throw error;
		});
	downloads.set(asset, pending);
	return pending;
}
