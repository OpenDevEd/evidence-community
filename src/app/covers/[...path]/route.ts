import { getLibraryConfig } from "@/config/library-config/server";
import { getFileStorage } from "@/lib/admin/file-runtime";
import { fileContentType } from "@/lib/admin/file-storage";
import { responseBytes } from "@/lib/response-bytes";

/** Raster covers only: anything else in the bucket, an SVG above all, is never served from this site. */
const COVER = /\.(?:png|jpe?g|webp)$/iu;

function notFound() {
	return new Response(null, { status: 404 });
}

/**
 * A cover from the library's public storage, served from this site so Next's image optimizer can resize it (see
 * CoverImage). The path names the storage host and bucket the cover's saved address has; only the library's own answer,
 * and the file comes from wherever its storage keeps it now.
 */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
	// One address per file: a query string would be a new cache entry and a new download each time.
	if (new URL(request.url).search) return notFound();
	const [host, bucket, ...path] = (await params).path;
	const config = await getLibraryConfig();
	const { url, publicBucket, r2 } = config.services.storage;
	const hosts = [url, r2?.publicUrl].flatMap((address) => (address ? [new URL(address).host] : []));
	if (!host || !hosts.includes(host) || bucket !== publicBucket || path.length === 0 || path.some((segment) => segment === "." || segment === "..")) return notFound();
	const file = path.join("/");
	if (!COVER.test(file)) return notFound();
	const bytes = await (await getFileStorage(config)).downloadPublic(file).catch(() => null);
	if (!bytes) return notFound();
	return new Response(responseBytes(bytes), { headers: { "Content-Type": fileContentType(file), "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" } });
}
