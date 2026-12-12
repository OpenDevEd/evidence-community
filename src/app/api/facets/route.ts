import { NextRequest, NextResponse } from "next/server";
import { getPublicFacetsJson } from "@/lib/search";
import { PUBLIC_READ_CACHE_CONTROL } from "@/lib/http-cache";
import { readPublicRequest } from "@/lib/public-query";

export async function GET(request: NextRequest) {
  const query = await readPublicRequest(request);
  if (query instanceof NextResponse) return query;
  return new NextResponse(await getPublicFacetsJson(query.params), {
    headers: { "Content-Type": "application/json", "Cache-Control": PUBLIC_READ_CACHE_CONTROL },
  });
}
