"use client";

import useSWR from "swr";
import { createContext, useContext, useMemo } from "react";
import type { Author } from "@/app/api/item/types";
import { linkedId, parseResolvedProfiles, type AuthorProfile } from "./profiles";

export const AuthorProfilesContext = createContext<Map<string, AuthorProfile> | undefined>(undefined);

export function useAuthorProfiles<T extends Author>(creators: readonly T[] | null | undefined) {
  const sharedProfiles = useContext(AuthorProfilesContext);
  const ids = [...new Set(creators?.flatMap(creator => linkedId(creator) ?? []) ?? [])].sort();
  const result = useSWR(!sharedProfiles && ids.length ? ["author-profiles", ...ids] : null, async ([, ...profileIds]) => {
    const batches = await Promise.all(Array.from({length: Math.ceil(profileIds.length / 100)}, async (_, index) => {
      const query = new URLSearchParams(profileIds.slice(index * 100, (index + 1) * 100).map(id => ["id", id]));
      const response = await fetch(`/api/author-profiles?${query}`, {cache: "no-store"});
      if (!response.ok) throw new Error("Author profiles are unavailable");
      return parseResolvedProfiles(await response.json());
    }));
    return {profiles: batches.flat()};
  }, {revalidateOnMount: true, errorRetryCount: 1});
  const fetchedProfiles = useMemo(() => new Map(result.data?.profiles.map(profile => [profile.id, profile])), [result.data]);
  const profiles = sharedProfiles ?? fetchedProfiles;
  return {...result, profiles, creators: creators?.map(creator => {
    const id = linkedId(creator);
    const profile = id ? profiles.get(id) : undefined;
    // The name is the record's: a newer one on Openscholar reaches readers only through an edit that is reviewed and
    // published. Affiliations saved on the record are from the time of writing; the profile's is the fallback.
    return profile && !creator.institutions?.length && profile.affiliation ? {...creator, institutions: [{display_name: profile.affiliation}]} : creator;
  })};
}
