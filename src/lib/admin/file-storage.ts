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
