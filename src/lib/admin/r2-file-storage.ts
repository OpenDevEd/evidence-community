import { AwsClient } from "aws4fetch";

import { LARGEST_PDF_BYTES, type LibraryServerConfig } from "@/config/library-config/schema";
import { EvidenceFileStorageError, storageWrite, type EvidenceFileStorage } from "./file-storage";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];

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
	/**
	 * Signs a request and sends it. The body goes to `fetch` beside the address, never in a `Request`: Next makes another
	 * `Request` from one, which loses how long the body is, and R2 refuses a file of unknown length (411).
	 */
	const send = async (path: string, init?: RequestInit) => {
		const { headers, url } = await client.sign(address(path), init);
		return fetch(url, { ...init, headers });
	};
	/** A write, tried again when R2 fails for a moment. */
	const write = (operation: string, path: string, init: RequestInit) =>
		storageWrite(operation, async () => {
			try {
				const response = await send(path, init);
				return { error: response.ok ? null : await failure(response) };
			} catch (error) {
				return { error: { message: error instanceof Error ? error.message : String(error), originalError: error } };
			}
		});
	return {
		/** The file's bytes, or null when R2 doesn't hold it. */
		async get(operation: string, path: string) {
			const response = await send(path);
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

/** A file R2 must hold: without it, the library has no such file. */
async function held(operation: string, bytes: Promise<Uint8Array | null>) {
	const file = await bytes;
	if (!file) throw new EvidenceFileStorageError(operation, "Object not found", true);
	return file;
}

/** A library's files, in its own folder of each R2 bucket the libraries share. */
export function createFileStorage(configuration: StorageConfiguration): EvidenceFileStorage {
	const { r2 } = configuration;
	const client = new AwsClient({ accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey, service: "s3", region: "auto" });
	const published = r2Folder(client, r2.endpoint, r2.publicBucket, configuration.publicBucket);
	const unpublished = r2Folder(client, r2.endpoint, r2.privateBucket, configuration.privateBucket);
	const publicBase = `${r2.publicUrl.replace(/\/$/u, "")}/`;

	return {
		async createSignedUpload(path) {
			return { path, signedUrl: await unpublished.signedUpload(path) };
		},
		downloadPrivate: (path) => held("private download", unpublished.get("private download", path)),
		downloadPublic: (path) => held("public download", published.get("public download", path)),
		uploadPrivate: (path, data, contentType) => unpublished.put("private upload", path, data, contentType, 3600),
		uploadPublic: (path, data, contentType) => published.put("public upload", path, data, contentType, 60),
		publicUrl: (path) => `${publicBase}${objectKey(configuration.publicBucket, path)}`,
		publicPath(url) {
			const folder = `${publicBase}${encodeURIComponent(configuration.publicBucket)}/`;
			return url.startsWith(folder) ? decodeURIComponent(url.slice(folder.length)) : null;
		},
		removePrivate: (paths) => unpublished.remove("private removal", paths),
		removePublic: (paths) => published.remove("public removal", paths),
	};
}
