import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { publicFilterResponse } from "@/lib/public-filter-response";
import { getCachedCollectionsResult } from "../cache";
import { PUBLIC_READ_CACHE_CONTROL } from "@/lib/http-cache";

export async function GET(request: Request) {
	await headers();
	const result = await getCachedCollectionsResult();

	if (!result.ok) {
		return NextResponse.json(
			{
				error: "INVALID_LIBRARY_COLLECTIONS",
				missingIds: result.missingIds,
			},
			{
				status: 503,
				headers: { "Cache-Control": "no-store" },
			},
		);
	}

	return publicFilterResponse(request, result.data, PUBLIC_READ_CACHE_CONTROL);
}
