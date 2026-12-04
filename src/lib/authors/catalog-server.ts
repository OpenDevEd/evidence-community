import "server-only";
import { authorCatalogRequest } from "./catalog-search";
import { isIndexId, parseAuthorCatalog, type AuthorProfile } from "./profiles";
import { readIndexCreators } from "./index-catalog";
import { NextResponse } from "next/server";
import { getLibraryConfig } from "@/config/library-config/server";
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "@/lib/http-cache";

export async function forwardAuthorProfileRequest(body: object, clerkUserId?: string) {
  const service = (await getLibraryConfig()).authentication.openScholar;
  const headers = {"Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL};
  try {
    const response = await authorCatalogRequest(service, {...body, ...(clerkUserId ? {clerkUserId} : {})});
    const result = await response.json();
    return NextResponse.json({...result, profileBaseUrl: new URL(service.libraryUrl).origin}, {status: response.status, headers});
  } catch (error) {
    console.error("Author profile catalog request failed", {libraryId: service.libraryId, error});
    return NextResponse.json({error: "Author profiles are unavailable. Try again shortly."}, {status: 503, headers});
  }
}

/**
 * Profiles and index people or organisations by ID: profiles from Openscholar in batches of 100, the rest from the index.
 * One that can't be read is left out, so callers keep the names they have.
 */
export async function readAuthorProfiles(ids: string[]): Promise<AuthorProfile[]> {
  const unique = [...new Set(ids)];
  const profileIds = unique.filter(id => !isIndexId(id));
  const [batches, indexed] = await Promise.all([
    Promise.all(Array.from({length: Math.ceil(profileIds.length / 100)}, async (_, index) => {
      const response = await forwardAuthorProfileRequest({operation: "resolve", profileIds: profileIds.slice(index * 100, (index + 1) * 100)});
      return response.ok ? parseAuthorCatalog(await response.json()).profiles : [];
    })),
    readIndexCreators(unique.filter(isIndexId)).catch((error: unknown) => {
      console.error("Reading creators from the index failed", {error});
      return [];
    }),
  ]);
  return [...batches.flat(), ...indexed];
}
