import { fileDisposition } from "@/lib/file-disposition";
import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { commonCitationStyle, type CitationData, type CitationStyle } from "./citation-formats";
import {
	loadCitationStyles,
	type CitationStyleAssets,
} from "./citation-styles";
import { cslStyle, formatBibliography } from "./citation-csl";
import {
	buildCitationDocument,
	type CitationDocumentFormat,
} from "./citation-document";
import { buildLibraryExportFilename } from "./library-exports";

type CitationDownloadSelection = {
	format: CitationDocumentFormat;
	style: unknown;
	locales: Record<string, unknown>;
	label: string;
};

export async function resolveCitationDownload(
	request: Request,
): Promise<CitationDownloadSelection | null> {
	const params = new URL(request.url).searchParams;
	const format = params.get("format");
	if (format !== "txt" && format !== "html") return null;
	const id = params.get("style");
	if (!id || id === "bibtex") return null;
	const selected: CitationStyle | undefined =
		commonCitationStyle(id) ?? (await loadCitationStyles()).find((style) => style.id === id);
	if (!selected) return null;
	// Only catalog-owned paths can reach the filesystem.
	const extra: CitationStyleAssets | undefined = selected.asset ? JSON.parse(
		gunzipSync(
			await readFile(join(process.cwd(), "public", selected.asset.slice(1))),
		).toString("utf8"),
	) : undefined;
	const style = cslStyle(selected, extra);
	if (!style) return null;
	return { format, style, locales: extra?.locales ?? {}, label: selected.label };
}

export function citationDownloadResponse(
	records: readonly CitationData[],
	selection: CitationDownloadSelection,
	options: {
		locale: string;
		numbered: boolean;
		fileName: string;
		libraryBaseUrl?: string;
	},
) {
	const citation = formatBibliography(
		records,
		options.locale,
		selection.style,
		selection.locales,
		options.numbered,
		options.libraryBaseUrl,
	);
	const filename = buildLibraryExportFilename(
		options.fileName,
		selection.format,
	);
	return new Response(
		buildCitationDocument(citation, selection.format, selection.label),
		{
			headers: {
				"Cache-Control": "no-store",
				"Content-Type": `${selection.format === "html" ? "text/html" : "text/plain"}; charset=utf-8`,
				"Content-Disposition": fileDisposition(filename, "attachment"),
				"X-Content-Type-Options": "nosniff",
				"Content-Security-Policy":
					"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
			},
		},
	);
}
