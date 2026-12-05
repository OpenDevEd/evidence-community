import { connection } from "next/server";
import { getLibraryConfig } from "@/config/library-config/server";

/**
 * The community's icon at the address browsers and crawlers ask for whatever a page's own icon links say. Without it
 * the answer was the whole not-found page, 624 KB and drawn each time (aied.openscholar.ai, 2026-12-05).
 */
export async function GET() {
	await connection();
	const { identity } = await getLibraryConfig();
	// Kept a day: a community can change its icon.
	return new Response(null, { status: 307, headers: { Location: identity.assets.favicon, "Cache-Control": "public, max-age=86400" } });
}
