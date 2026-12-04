import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAuthorProfiles } from "@/lib/authors/catalog-server";
import { INDEX_ID } from "@/lib/authors/profiles";
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "@/lib/http-cache";

/** Openscholar profile IDs, and index IDs of people and organisations creators link. */
const idsSchema = z.array(z.string().regex(/^[a-z0-9]{1,128}$/).or(z.string().regex(INDEX_ID))).min(1).max(100);

export async function GET(request: NextRequest) {
  const ids = idsSchema.safeParse(request.nextUrl.searchParams.getAll("id"));
  if (!ids.success) return NextResponse.json({error: "Invalid author profile IDs"}, {status: 400, headers: {"Cache-Control": "no-store"}});
  return NextResponse.json({profiles: await readAuthorProfiles(ids.data)}, {headers: {"Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL}});
}
