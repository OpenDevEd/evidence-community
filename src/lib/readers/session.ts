import "server-only";

import { headers as requestHeaders } from "next/headers";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { getLibraryConfig } from "@/config/library-config/server";

import { clerkUserIdOf } from "./data";
import { readerIdentity, type Reader } from "./identity";
import { getReaderAuthForConfig } from "./instance";

/** The signed-in reader or admin, read from this request's session cookie. */
export async function getSignedInReader(
	headers?: Headers,
	config?: LibraryServerConfig,
): Promise<Reader | null> {
	const { auth } = await getReaderAuthForConfig(config ?? (await getLibraryConfig()));
	const session = await auth.api.getSession({ headers: headers ?? (await requestHeaders()) });
	const { id, name, image } = session?.user ?? {};
	return readerIdentity(id, name, image);
}

/**
 * The signed-in person with their Clerk user ID, which OpenScholar decides
 * admin roles by. The ID lives only on their OpenScholar account link, which
 * Better Auth writes from the token Clerk issued.
 */
export async function getSignedInOpenScholarUser(headers: Headers, config: LibraryServerConfig) {
	const reader = await getSignedInReader(headers, config);
	if (!reader) return null;
	const { database } = await getReaderAuthForConfig(config);
	const clerkUserId = await clerkUserIdOf(database, reader.id);
	return clerkUserId ? { ...reader, clerkUserId } : null;
}
