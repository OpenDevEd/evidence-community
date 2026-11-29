import { notFound } from "next/navigation";
import { connection } from "next/server";

import { getDatabaseForConfig } from "@/db";
import { redirect } from "@/i18n/routing";
import { collectionOwner } from "@/lib/readers/data";
import { getSignedInReader } from "@/lib/readers/session";
import { getConfigForEnabledFeature } from "@/lib/runtime-feature";

// Only redirects, so there is nothing to show while it waits.
export const instant = false;

type Query = Record<string, string | string[] | undefined>;

/** Where a link that names a reader's collection (`?collectionId=`, as Openscholar links one) opens it: its owner's profile, with the rest of the address kept. That profile decides who may see it. */
async function ownerProfile(config: NonNullable<Awaited<ReturnType<typeof getConfigForEnabledFeature>>>, query: Query) {
	const collectionId = typeof query.collectionId === "string" ? query.collectionId : null;
	if (!collectionId) return null;
	const owner = await collectionOwner(await getDatabaseForConfig(config), collectionId);
	if (!owner) notFound();
	// Every value of the address goes on, a filter given twice (`country=KE&country=UG`) as twice.
	const kept = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => (value === undefined ? [] : [value].flat().map((one) => [name, one]))));
	return `/profile/${owner}?${kept}`;
}

/** The signed-in reader's own profile, or, with a collection named, the profile that holds it, open on it: the reader's own, or one shared with them. */
export default async function OwnProfilePage(props: { params: Promise<{ locale: string }>; searchParams: Promise<Query> }) {
	await connection();
	const config = await getConfigForEnabledFeature("readerAccounts");
	if (!config) notFound();
	const [{ locale }, query] = await Promise.all([props.params, props.searchParams]);
	const shared = await ownerProfile(config, query);
	if (shared) redirect({ href: shared, locale });
	const reader = await getSignedInReader(undefined, config);
	if (!reader) notFound();
	redirect({ href: `/profile/${reader.id}`, locale });
}
