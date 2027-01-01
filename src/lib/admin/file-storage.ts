import { createClient } from "@supabase/supabase-js";

import type { LibraryServerConfig } from "@/config/library-config/schema";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];

export type SignedFileUpload = {
	path: string;
	signedUrl: string;
};

export interface EvidenceFileStorage {
	createSignedUpload(path: string): Promise<SignedFileUpload>;
	downloadPrivate(path: string): Promise<Uint8Array>;
	downloadPublic(path: string): Promise<Uint8Array>;
	uploadPrivate(
		path: string,
		data: Uint8Array,
		contentType: string,
	): Promise<void>;
	uploadPublic(
		path: string,
		data: Uint8Array,
		contentType: string,
	): Promise<void>;
	publicUrl(path: string): string;
	/** The path of a file this storage serves at a public address, or null for an address elsewhere. */
	publicPath(url: string): string | null;
	removePrivate(paths: string[]): Promise<void>;
	removePublic(paths: string[]): Promise<void>;
}

/** Supabase's storage, which the copy to R2 also asks what it holds. */
type SupabaseFileStorage = EvidenceFileStorage & {
	/** Whether Supabase still holds a file, asked without having it sent. */
	holds(bucket: "private" | "public", path: string): Promise<boolean>;
	listPrivate(): Promise<string[]>;
};

export class EvidenceFileStorageError extends Error {
	constructor(
		operation: string,
		message: string,
		/** The object isn't there, as opposed to storage failing to answer. */
		readonly missing = false,
	) {
		super(`Storage ${operation} failed: ${message}`);
		this.name = "EvidenceFileStorageError";
	}
}

/** What a stored file is, from its name: storage only holds PDFs and their covers. */
export const fileContentType = (path: string) =>
	/\.pdf$/iu.test(path) ? "application/pdf" : /\.png$/iu.test(path) ? "image/png" : /\.webp$/iu.test(path) ? "image/webp" : "image/jpeg";

/** Supabase answers a missing object with 404, or 400 carrying `statusCode: "404"` on older servers. */
const missingObject = (error: { message: string; status?: unknown; statusCode?: unknown }) =>
	error.status === 404 || error.statusCode === "404" || /not.?found/iu.test(error.message);

type StorageFailure = { message: string; status?: number; code?: string; originalError?: unknown };

/** A network error's reasons, outermost first: `fetch failed` says little, its cause (`ECONNRESET`, a timeout) says why. */
function causeChain(error: unknown): string {
	const reasons: string[] = [];
	for (let cause = error; cause instanceof Error && reasons.length < 5; cause = cause.cause) {
		const code = (cause as { code?: unknown }).code;
		reasons.push(typeof code === "string" ? `${cause.message} [${code}]` : cause.message);
	}
	return reasons.join(" <- ");
}

/** What the storage service said, for the log: the HTTP status and its error code, the message, and why a request got no response. */
function describeStorageFailure(error: StorageFailure) {
	const cause = error.originalError === undefined ? "" : ` (${causeChain(error.originalError)})`;
	const status = error.status === undefined ? "no response" : `HTTP ${error.status}${error.code ? ` ${error.code}` : ""}`;
	return `${status}: ${error.message}${cause}`;
}

const STORAGE_WRITE_DELAYS_MS = [1_000, 4_000];

/**
 * A write the storage service can fail for a moment (no response, a lock, 429 or a 5xx) is tried again twice, so one
 * hiccup doesn't end an import of thousands of files. Anything else fails at once.
 */
export async function storageWrite(operation: string, write: () => Promise<{ error: StorageFailure | null }>) {
	for (let attempt = 0; ; attempt += 1) {
		const { error } = await write();
		if (!error) return;
		// 423 is a storage lock the service asks clients to wait out.
		const transient = error.status === undefined || error.status === 423 || error.status === 429 || error.status >= 500;
		if (!transient || attempt >= STORAGE_WRITE_DELAYS_MS.length)
			throw new EvidenceFileStorageError(operation, describeStorageFailure(error));
		await new Promise((resolve) => setTimeout(resolve, STORAGE_WRITE_DELAYS_MS[attempt]));
	}
}

export function createSupabaseFileStorage(
	configuration: StorageConfiguration,
): SupabaseFileStorage {
	const client = createClient(
		configuration.url,
		configuration.serviceRoleKey,
		{
			auth: {
				autoRefreshToken: false,
				detectSessionInUrl: false,
				persistSession: false,
			},
		},
	);

	return {
		async createSignedUpload(path) {
			const { data, error } = await client.storage
				.from(configuration.privateBucket)
				.createSignedUploadUrl(path, { upsert: true });
			if (error) {
				throw new EvidenceFileStorageError(
					"signed upload",
					error.message,
				);
			}
			return { path: data.path, signedUrl: data.signedUrl };
		},

		async downloadPrivate(path) {
			const { data, error } = await client.storage
				.from(configuration.privateBucket)
				.download(path);
			if (error) {
				throw new EvidenceFileStorageError(
					"private download",
					error.message,
					missingObject(error),
				);
			}
			return new Uint8Array(await data.arrayBuffer());
		},

		async downloadPublic(path) {
			const { data, error } = await client.storage
				.from(configuration.publicBucket)
				.download(path);
			if (error) {
				throw new EvidenceFileStorageError(
					"public download",
					error.message,
					missingObject(error),
				);
			}
			return new Uint8Array(await data.arrayBuffer());
		},

		async uploadPrivate(path, data, contentType) {
			await storageWrite("private upload", () =>
				client.storage.from(configuration.privateBucket).upload(path, data, { cacheControl: "3600", contentType, upsert: true }),
			);
		},

		async uploadPublic(path, data, contentType) {
			await storageWrite("public upload", () =>
				client.storage.from(configuration.publicBucket).upload(path, data, { cacheControl: "60", contentType, upsert: true }),
			);
		},

		publicUrl(path) {
			return client.storage
				.from(configuration.publicBucket)
				.getPublicUrl(path).data.publicUrl;
		},

		publicPath(url) {
			const folder = client.storage.from(configuration.publicBucket).getPublicUrl("").data.publicUrl;
			return url.startsWith(folder) ? decodeURIComponent(url.slice(folder.length)) : null;
		},

		async holds(bucket, path) {
			return (await client.storage.from(bucket === "public" ? configuration.publicBucket : configuration.privateBucket).exists(path)).data;
		},

		async listPrivate() {
			const paths: string[] = [];
			for (let cursor: string | undefined, more = true; more; ) {
				const { data, error } = await client.storage.from(configuration.privateBucket).listV2({ limit: 1_000, with_delimiter: false, ...(cursor ? { cursor } : {}) });
				if (error) throw new EvidenceFileStorageError("private listing", error.message);
				// Without folders, an entry's name is its whole path.
				paths.push(...data.objects.map(({ name }) => name));
				cursor = data.nextCursor;
				more = data.hasNext && cursor !== undefined;
			}
			return paths;
		},

		async removePrivate(paths) {
			if (paths.length === 0) return;
			await storageWrite("private removal", () => client.storage.from(configuration.privateBucket).remove(paths));
		},

		async removePublic(paths) {
			if (paths.length === 0) return;
			await storageWrite("public removal", () => client.storage.from(configuration.publicBucket).remove(paths));
		},
	};
}
