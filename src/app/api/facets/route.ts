import { NextRequest, NextResponse } from "next/server";
import { getPublicFacetsJson } from "@/lib/search";
import { PUBLIC_READ_CACHE_CONTROL } from "@/lib/http-cache";
import { publicFilterResponse } from "@/lib/public-filter-response";
import { readPublicRequest } from "@/lib/public-query";

export async function GET(request: NextRequest) {
  const query = await readPublicRequest(request);
  if (query instanceof NextResponse) return query;
  return publicFilterResponse(request, await getPublicFacetsJson(query.params), PUBLIC_READ_CACHE_CONTROL);
}
