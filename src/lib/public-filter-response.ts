import "server-only";
import { hash } from "node:crypto";
import { fresh } from "fresh";
import { NextResponse } from "next/server";

// Next can reuse a byte array on a cache hit. With a string, even a 304 or a
// single folder lookup decodes the whole tree before we can check the tag.
export function filterJson(data: object) {
	const json = new TextEncoder().encode(JSON.stringify(data));
	return { json, etag: `W/"${hash("sha256", json, "base64url")}"` };
}

const decoder = new TextDecoder();

export function parseFilterJson<T>(json: Uint8Array): T {
	return JSON.parse(decoder.decode(json));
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
	return new NextResponse(decoder.decode(json), { headers });
}
