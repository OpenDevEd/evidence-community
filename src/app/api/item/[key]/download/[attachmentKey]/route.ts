import { fileDisposition } from "@/lib/file-disposition";
import { NextRequest, NextResponse } from "next/server";
import { getItemRaw } from "../../route";
import { readPublicDownload } from "@/lib/public-item-files";
import { PDFDocument } from "pdf-lib";
import { fetchPublicFile, publicRequest } from "@/lib/public-fetch";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { getLibraryConfig } from "@/config/library-config/server";
import { getFileStorage } from "@/lib/admin/file-runtime";
import { buildSiteUrl } from "@/lib/site-url";
import { responseBytes } from "@/lib/response-bytes";

/** The PDF with its record's title, or null when it can't be rewritten (an encrypted one, say). */
async function titledPdf(data: Uint8Array, title: string | null) {
	try {
		const pdfDoc = await PDFDocument.load(data);
		pdfDoc.setTitle(title || "");
		return await pdfDoc.save();
	} catch (error) {
		console.error("Error modifying PDF metadata:", error);
		return null;
	}
}

/**
 * A PDF to send, or null when it can't be had. One this library stores (`stored`, its path) comes from its storage,
 * which knows where it is now and whether it was taken down, and goes out as it is when it can't take a title. Any
 * other comes from its address, which answers for itself when what it sends is no PDF.
 */
async function pdfToSend({ url, title }: { url: string; title: string | null }, stored: string | null, config: LibraryServerConfig) {
	try {
		if (stored !== null) {
			const data = await (await getFileStorage(config)).downloadPublic(stored);
			return (await titledPdf(data, title)) ?? data;
		}
		const { data } = await fetchPublicFile(new URL(url), { accept: "application/pdf", timeoutMs: 30_000, maxBytes: config.services.storage.maxPdfBytes });
		return await titledPdf(data, title);
	} catch (error) {
		console.error("Error reading PDF:", error);
		return null;
	}
}

type SourceAnswer = Awaited<ReturnType<typeof publicRequest>>;

/** Whether a source's answer can pass through as a saved file: it came, and its source doesn't save it already. */
function passable(response: SourceAnswer) {
	if (!response.ok || !response.body) return false;
	return !/^\s*attachment/iu.test(response.headers.get("content-disposition") ?? "");
}

/** The headers a passed-through file is saved with, under its own name. */
function savedHeaders(source: Pick<Headers, "get">, filename: string | null | undefined) {
	const headers = new Headers({
		"Content-Type": source.get("content-type") ?? "application/octet-stream",
		"Content-Disposition": filename ? fileDisposition(filename, "attachment") : "attachment",
		"X-Content-Type-Options": "nosniff",
	});
	// The body arrives decoded: a compressed answer's length is not what passes through.
	const length = source.get("content-length");
	if (length && !source.get("content-encoding")) headers.set("Content-Length", length);
	return headers;
}

/**
 * A file saved rather than shown: the source's own answer when it already says so, otherwise its bytes passed through
 * with this address's name on them, so a picture or a text file a browser would show still saves and the reader stays
 * on the record. Passed through as it arrives, never held, whatever its size.
 */
async function savedFile(url: string, filename: string | null | undefined) {
	const response = await publicRequest(new URL(url), { method: "GET" }).catch(() => null);
	if (!response) return NextResponse.redirect(url);
	if (!passable(response)) {
		await response.body?.cancel();
		return NextResponse.redirect(url);
	}
	return new NextResponse(response.body as ReadableStream<Uint8Array>, { status: 200, headers: savedHeaders(response.headers, filename) });
}

export async function GET(
	request: NextRequest,
	props: { params: Promise<{ key: string; attachmentKey: string }> }
) {
	const { key: itemKey, attachmentKey } = await props.params;
	// `?download` saves the file (a supplement's Download); without it, the browser shows a PDF.
	const disposition = request.nextUrl.searchParams.has("download") ? "attachment" : "inline";

	const config = await getLibraryConfig();
	const result = await getItemRaw(itemKey, config, (database) =>
		readPublicDownload(database, itemKey, attachmentKey, config),
	);

	if (!result.item) {
		return NextResponse.json(
			{ error: "Item not found" },
			{ status: 404 }
		);
	}

	if (!result.item.attachmentsData) {
		return NextResponse.json(
			{ error: "Item or attachments not found" },
			{ status: 404 }
		);
	}

	const attachment = result.item.attachmentsData.find(
		(a) => a.key === attachmentKey
	);

	// The community's own address: behind the proxy, `request.url` names the container (https://localhost:3000).
	const itemPageUrl = new URL(buildSiteUrl(`/lib/${itemKey}`, config.identity.baseUrl));
	itemPageUrl.searchParams.set("error", "PDFNotFound");
	if (!attachment || !attachment.url) return NextResponse.redirect(itemPageUrl);

	const isPDF = attachment.contentType?.toLowerCase().includes("pdf");

	if (isPDF) {
		const stored = (await getFileStorage(config)).publicPath(attachment.url);
		const pdf = await pdfToSend({ url: attachment.url, title: attachment.title }, stored, config);

		if (pdf) {
			return new NextResponse(responseBytes(pdf), {
				status: 200,
				headers: {
					"Content-Type": "application/pdf",
					"Content-Disposition": attachment.filename ? fileDisposition(attachment.filename, disposition) : `${disposition};`,
					// The record's page is the one search engines list; the file would otherwise count as a duplicate of it.
					Link: `<${buildSiteUrl(`/lib/${result.item.key}`, config.identity.baseUrl)}>; rel="canonical"`,
					"Item-Key": itemKey,
					"Attachment-Key": attachmentKey,
				},
			});
		}

		// The library's own file is gone or can't be read. Its saved address could still send one that was taken down.
		if (stored !== null) return NextResponse.redirect(itemPageUrl);
	}

	// Any other file, or a PDF that could not be read: saved when asked, otherwise from its source.
	return disposition === "attachment" ? savedFile(attachment.url, attachment.filename) : NextResponse.redirect(attachment.url);
}
