import { hasMatchingRequestOrigin } from "@/lib/runtime-routing";
import { connection, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { forwardAuthorProfileRequest } from "@/lib/authors/catalog-server";
import {
	LAST_INDEX_PAGE,
	searchIndexCreators,
} from "@/lib/authors/index-catalog";
import { ADMIN_CONTENT_PERMISSION } from "@/lib/admin/access";
import { ADMIN_RESPONSE_HEADERS, handleAdminResponse } from "@/lib/admin/http";

/** A JSON object: the operation and its arguments, which Openscholar checks for the operations it answers. */
const requestBody = z.record(z.string(), z.unknown());

const indexSearch = z
	.object({
		operation: z.literal("index"),
		search: z.string().trim().min(1).max(200),
		page: z.number().int().min(0).max(LAST_INDEX_PAGE),
	})
	.strict();

/** People and organisations with papers on Openscholar, read from the index with the community's search key. */
async function answerIndexSearch(
	{ search, page }: { search: string; page: number },
	signal: AbortSignal,
) {
	try {
		return NextResponse.json(
			await searchIndexCreators(search, page, signal),
			{
				headers: ADMIN_RESPONSE_HEADERS,
			},
		);
	} catch (error) {
		console.error("Searching the index for creators failed", {
			search,
			error,
		});
		return NextResponse.json(
			{
				error: "Openscholar's search is unavailable. Try again shortly.",
			},
			{ status: 502, headers: ADMIN_RESPONSE_HEADERS },
		);
	}
}

export async function POST(request: NextRequest) {
	await connection();
	if (!hasMatchingRequestOrigin(request.nextUrl, request.headers))
		return NextResponse.json(
			{ error: "Invalid request origin" },
			{ status: 403, headers: ADMIN_RESPONSE_HEADERS },
		);
	return handleAdminResponse(
		request,
		ADMIN_CONTENT_PERMISSION,
		async (session) => {
			const body = requestBody.safeParse(
				await request.json().catch(() => null),
			);
			if (!body.success)
				return NextResponse.json(
					{ error: "Invalid request" },
					{ status: 400, headers: ADMIN_RESPONSE_HEADERS },
				);
			const index = indexSearch.safeParse(body.data);
			return index.success
				? answerIndexSearch(index.data, request.signal)
				: forwardAuthorProfileRequest(body.data, session.clerkUserId);
		},
	);
}
