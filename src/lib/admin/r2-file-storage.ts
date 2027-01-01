import { AwsClient } from "aws4fetch";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { EvidenceFileStorageError, fileContentType, storageWrite, type EvidenceFileStorage, type SupabaseFileStorage } from "./file-storage";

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
function r2Folder(client: AwsClient, endpoint: string, bucket: string, folder: string, maxBytes: number) {
	const address = (path: string) => `${endpoint.replace(/\/$/u, "")}/${bucket}/${objectKey(folder, path)}`;
	/** A write, tried again when R2 fails for a moment. Answers the status it ended with. */
	async function write(operation: string, path: string, init: RequestInit, accepted: number[] = []) {
		let status = 0;
		await storageWrite(operation, async () => {
			try {
				const response = await client.fetch(address(path), init);
				status = response.status;
				return { error: response.ok || accepted.includes(status) ? null : await failure(response) };
			} catch (error) {
				return { error: { message: error instanceof Error ? error.message : String(error), originalError: error } };
			}
		});
		return status;
	}
	return {
		/** The file's bytes, or null when R2 doesn't hold it. */
		async get(operation: string, path: string) {
			const response = await client.fetch(address(path));
			if (response.status === 404) {
				await response.body?.cancel();
				return null;
			}
			if (!response.ok) {
				const { message, status } = await failure(response);
				throw new EvidenceFileStorageError(operation, `HTTP ${status}: ${message}`);
			}
			// An upload goes straight from an editor's browser to R2, which has no size limit of its own.
			if (Number(response.headers.get("content-length")) > maxBytes) {
				await response.body?.cancel();
				throw new EvidenceFileStorageError(operation, "the file is larger than the library takes");
			}
			return new Uint8Array(await response.arrayBuffer());
		},
		async put(operation: string, path: string, data: Uint8Array, contentType: string, cacheSeconds: number) {
			await write(operation, path, { method: "PUT", body: new Uint8Array(data), headers: { "Content-Type": contentType, "Cache-Control": `max-age=${cacheSeconds}` } });
		},
		/** Stores a file R2 doesn't hold yet. False when it already did, and that file stays as it is. */
		async putNew(operation: string, path: string, data: Uint8Array, contentType: string, cacheSeconds: number) {
			const status = await write(operation, path, { method: "PUT", body: new Uint8Array(data), headers: { "Content-Type": contentType, "Cache-Control": `max-age=${cacheSeconds}`, "If-None-Match": "*" } }, [412]);
			return status !== 412;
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

/**
 * A library's files in R2, while Supabase still holds the ones stored before the move. New files go to R2. One R2
 * doesn't hold is read from Supabase, and a public one is then kept in R2, so Supabase sends each file once. A removal
 * takes the file out of both: one left in Supabase would be read from there and put back in public view.
 */
export function createR2FileStorage(r2: R2Configuration, configuration: Pick<StorageConfiguration, "privateBucket" | "publicBucket" | "maxPdfBytes">, supabase: SupabaseFileStorage): EvidenceFileStorage {
	// Retries are `storageWrite`'s.
	const client = new AwsClient({ accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey, service: "s3", region: "auto", retries: 0 });
	const published = r2Folder(client, r2.endpoint, r2.publicBucket, configuration.publicBucket, configuration.maxPdfBytes);
	const unpublished = r2Folder(client, r2.endpoint, r2.privateBucket, configuration.privateBucket, configuration.maxPdfBytes);
	const publicBase = `${r2.publicUrl.replace(/\/$/u, "")}/`;

	/**
	 * Keeps what Supabase sent, and refuses it when the file has been removed: Supabase goes on sending a removed file
	 * for a while, and a record may be withdrawn while its file is being read. A removal leaves Supabase first, so a
	 * file it still holds once the copy is made has its copy removed by that removal, and any other copy goes here.
	 */
	async function keep(path: string, bytes: Uint8Array) {
		const made = await published.putNew("public copy", path, bytes, fileContentType(path), 60).catch((error: unknown) => {
			// The reader has the file either way; the next read tries the copy again.
			console.error(JSON.stringify({ event: "file-not-kept-in-r2", path, error: error instanceof Error ? error.message : String(error) }));
			return false;
		});
		let removed = true;
		try {
			removed = !(await supabase.holdsPublic(path));
		} finally {
			if (removed && made) await published.remove("public copy removal", [path]);
		}
		if (removed) throw new EvidenceFileStorageError("public download", "the file was removed", true);
	}

	return {
		async createSignedUpload(path) {
			return { path, signedUrl: await unpublished.signedUpload(path) };
		},
		async downloadPrivate(path) {
			return (await unpublished.get("private download", path)) ?? supabase.downloadPrivate(path);
		},
		async downloadPublic(path) {
			const held = await published.get("public download", path);
			if (held) return held;
			const bytes = await supabase.downloadPublic(path);
			await keep(path, bytes);
			return bytes;
		},
		uploadPrivate: (path, data, contentType) => unpublished.put("private upload", path, data, contentType, 3600),
		uploadPublic: (path, data, contentType) => published.put("public upload", path, data, contentType, 60),
		publicUrl: (path) => `${publicBase}${objectKey(configuration.publicBucket, path)}`,
		publicPath(url) {
			const folder = `${publicBase}${encodeURIComponent(configuration.publicBucket)}/`;
			return url.startsWith(folder) ? decodeURIComponent(url.slice(folder.length)) : supabase.publicPath(url);
		},
		async removePrivate(paths) {
			await supabase.removePrivate(paths);
			await unpublished.remove("private removal", paths);
		},
		async removePublic(paths) {
			await supabase.removePublic(paths);
			await published.remove("public removal", paths);
		},
	};
}
