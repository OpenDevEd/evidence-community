import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { getLibraryConfig } from "@/config/library-config/server";
import { EVIDENCE_DATA, libraryHost } from "./data";
import type { CheckCounts } from "./filter";

/** The built data ships in public/, so the server reads the small parts of it straight from disk. */
export async function readEvidenceData<T>(file: string): Promise<T> {
	return JSON.parse(await readFile(path.join(process.cwd(), "public", EVIDENCE_DATA, file), "utf8")) as T;
}

// Every public page checks the host. Only the built map is immutable, so
// keep its metadata and compare against the current library on each read.
type Metadata = { host: string; points: number; library: number; checks: CheckCounts };
let metadata: Promise<Metadata> | undefined;
export function evidenceMetadata() {
	metadata ??= readEvidenceData<Metadata>("meta.json").catch((error) => {
		metadata = undefined;
		throw error;
	});
	return metadata;
}

export async function hasEvidenceMap() {
	const [config, meta] = await Promise.all([getLibraryConfig(), evidenceMetadata()]);
	return libraryHost(config.identity.baseUrl) === meta.host;
}
