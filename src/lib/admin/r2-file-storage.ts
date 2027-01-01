import { AwsClient } from "aws4fetch";

import { LARGEST_PDF_BYTES, type LibraryServerConfig } from "@/config/library-config/schema";
import { EvidenceFileStorageError, storageWrite, type EvidenceFileStorage } from "./file-storage";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];
type R2Configuration = NonNullable<StorageConfiguration["r2"]>;

/** How long an editor's browser has to start sending a file. */
const UPLOAD_SECONDS = 2 * 60 * 60;

/** What R2 says went wrong, from the code in its XML answer. */
async function failure(response: Response) {
	const code = /<Code>([^<]+)<\/Code>/u.exec(await response.text().catch(() => ""))?.[1];
	return { message: code ?? response.statusText, status: response.status };
}

/** One library's files in a bucket every library shares: each keeps its own under `folder`. */
function r2Folder(client: AwsClient, endpoint: string, bucket: string, folder: string) {
	const address = (path: string) => `${endpoint.replace(/\/$/u, "")}/${bucket}/${objectKey(folder, path)}`;
	/** A write, tried again when R2 fails for a moment. */
	const write = (operation: string, path: string, init: RequestInit) =>
		storageWrite(operation, async () => {
			try {
				const response = await client.fetch(address(path), init);
				return { error: response.ok ? null : await failure(response) };
			} catch (error) {
				return { error: { message: error instanceof Error ? error.message : String(error), originalError: error } };
			}
		});
	return {
		/** The file's bytes, or null when R2 doesn't hold it. */
		async get(operation: string, path: string) {
			const response = await client.fetch(address(path));
			if (response.status === 404) {
				// Read, not cancelled: Next keeps a copy of every response, and a cancelled one waits for its copy for ever.
				await response.arrayBuffer();
				return null;
			}
			if (!response.ok) {
				const { message, status } = await failure(response);
				throw new EvidenceFileStorageError(operation, `HTTP ${status}: ${message}`);
			}
			// An editor's browser uploads straight to R2, which has no size limit of its own.
			if (Number(response.headers.get("content-length")) > LARGEST_PDF_BYTES) {
				// Not awaited, for the same reason.
				void response.body?.cancel().catch(() => undefined);
				throw new EvidenceFileStorageError(operation, "the file is larger than any library takes");
			}
			return new Uint8Array(await response.arrayBuffer());
		},
		put: (operation: string, path: string, data: Uint8Array, contentType: string, cacheSeconds: number) =>
			write(operation, path, { method: "PUT", body: new Uint8Array(data), headers: { "Content-Type": contentType, "Cache-Control": `max-age=${cacheSeconds}` } }),
		/** Every file in the folder by its path, each with the MD5 R2 keeps of it. */
		async list(operation: string) {
			const files = new Map<string, string>();
			for (let after: string | undefined, more = true; more; ) {
				const query = new URLSearchParams({ "list-type": "2", "encoding-type": "url", prefix: `${folder}/`, ...(after ? { "continuation-token": after } : {}) });
				const response = await client.fetch(`${endpoint.replace(/\/$/u, "")}/${bucket}?${query}`);
				if (!response.ok) {
					const { message, status } = await failure(response);
					throw new EvidenceFileStorageError(operation, `HTTP ${status}: ${message}`);
				}
				const answer = await response.text();
				for (const file of answer.split("<Contents>").slice(1)) {
					const [, key] = /<Key>([^<]+)<\/Key>/u.exec(file)!;
					files.set(decodeURIComponent(key!.replaceAll("+", " ")).slice(folder.length + 1), /<ETag>(?:&quot;|")([0-9a-f]{32})/u.exec(file)?.[1] ?? "");
				}
				after = /<NextContinuationToken>([^<]+)</u.exec(answer)?.[1];
				more = after !== undefined;
			}
			return files;
		},
		async remove(operation: string, paths: readonly string[]) {
			await Promise.all(paths.map((path) => write(operation, path, { method: "DELETE" })));
		},
		async signedUpload(path: string) {
			return (await client.sign(`${address(path)}?X-Amz-Expires=${UPLOAD_SECONDS}`, { method: "PUT", aws: { signQuery: true } })).url;
		},
	};
}

/** A file's place in the shared bucket, as an address writes it. A path may never climb out of its library's folder. */
function objectKey(folder: string, path: string) {
	const segments = path.split("/");
	if (segments.some((segment) => segment === "." || segment === "..")) throw new EvidenceFileStorageError("path", `"${path}" is not a file's path`);
	return [folder, ...segments].map(encodeURIComponent).join("/");
}

/** A library's two folders in R2. */
export function r2Folders(r2: R2Configuration, configuration: Pick<StorageConfiguration, "privateBucket" | "publicBucket">) {
	// Retries are `storageWrite`'s.
	const client = new AwsClient({ accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey, service: "s3", region: "auto", retries: 0 });
	return {
		published: r2Folder(client, r2.endpoint, r2.publicBucket, configuration.publicBucket),
		unpublished: r2Folder(client, r2.endpoint, r2.privateBucket, configuration.privateBucket),
	};
}

/** Does a write in both stores, and fails when either does, once both have been tried. */
async function inBoth(...writes: Promise<void>[]) {
	for (const result of await Promise.allSettled(writes)) if (result.status === "rejected") throw result.reason;
}

/**
 * Takes files out of Supabase, and only then out of R2, even when Supabase fails. In that order a file the copy tool
 * puts in R2 meanwhile never outlives the removal: the tool keeps a copy only while Supabase still holds the file.
 */
async function removeFromBoth(fromSupabase: Promise<void>, fromR2: () => Promise<void>) {
	const [removed] = await Promise.allSettled([fromSupabase]);
	await fromR2();
	if (removed.status === "rejected") throw removed.reason;
}

/**
 * A library's files while they move from Supabase to R2. They are read from R2, and from Supabase when R2 doesn't hold
 * one yet; `npm run files:copy-to-r2` copies those. Everything is written to both, so an address saved before the move
 * goes on working. A removal leaves both, or the file would be read from
 * the one that kept it.
 */
export function createR2FileStorage(r2: R2Configuration, configuration: Pick<StorageConfiguration, "privateBucket" | "publicBucket">, supabase: EvidenceFileStorage): EvidenceFileStorage {
	const { published, unpublished } = r2Folders(r2, configuration);
	const publicBase = `${r2.publicUrl.replace(/\/$/u, "")}/`;

	return {
		async createSignedUpload(path) {
			return { path, signedUrl: await unpublished.signedUpload(path) };
		},
		downloadPrivate: async (path) => (await unpublished.get("private download", path)) ?? supabase.downloadPrivate(path),
		downloadPublic: async (path) => (await published.get("public download", path)) ?? supabase.downloadPublic(path),
		uploadPrivate: (path, data, contentType) => inBoth(unpublished.put("private upload", path, data, contentType, 3600), supabase.uploadPrivate(path, data, contentType)),
		uploadPublic: (path, data, contentType) => inBoth(published.put("public upload", path, data, contentType, 60), supabase.uploadPublic(path, data, contentType)),
		publicUrl: (path) => `${publicBase}${objectKey(configuration.publicBucket, path)}`,
		publicPath(url) {
			const folder = `${publicBase}${encodeURIComponent(configuration.publicBucket)}/`;
			return url.startsWith(folder) ? decodeURIComponent(url.slice(folder.length)) : supabase.publicPath(url);
		},
		removePrivate: (paths) => removeFromBoth(supabase.removePrivate(paths), () => unpublished.remove("private removal", paths)),
		removePublic: (paths) => removeFromBoth(supabase.removePublic(paths), () => published.remove("public removal", paths)),
	};
}
