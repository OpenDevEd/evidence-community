import "server-only";
import { hash } from "node:crypto";
import { fresh } from "fresh";
import { NextResponse } from "next/server";

// Calculate the validator once with the cached answer. A byte change to the
// counts or either tree invalidates the reader's copy, whichever encoding Next uses.
export function filterJson(data: object) {
	const json = JSON.stringify(data);
	return { json, etag: `W/"${hash("sha256", json, "base64url")}"` };
}

export function publicFilterResponse(
	request: Request,
	{ json, etag }: ReturnType<typeof filterJson>,
	cacheControl: string,
) {
	const headers = new Headers({ "Cache-Control": cacheControl, Vary: "Accept-Encoding", ETag: etag });
	const match = request.headers.get("if-none-match");
	if (match && fresh({ "if-none-match": match }, { getHeader: name => headers.get(name) })) {
		return new NextResponse(null, { status: 304, headers });
	}

	headers.set("Content-Type", "application/json");
	return new NextResponse(json, { headers });
}
