import { isDeepStrictEqual } from "node:util";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { RevisionAwareResourceFactory } from "@/lib/revision-aware-resource";
import { createSupabaseFileStorage, type EvidenceFileStorage } from "./file-storage";
import { createR2FileStorage } from "./r2-file-storage";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];

/** Where a library keeps its files: R2 when its configuration names it, which Openscholar's always do, or Supabase. */
export function createFileStorage(configuration: StorageConfiguration): EvidenceFileStorage {
	const supabase = createSupabaseFileStorage(configuration);
	return configuration.r2 ? createR2FileStorage(configuration.r2, configuration, supabase) : supabase;
}

export class RevisionAwareFileStorageFactory {
	readonly #factory = new RevisionAwareResourceFactory(
		"File storage",
		(configuration: StorageConfiguration) => ({
			value: createFileStorage(configuration),
		}),
		{
			configurationEquals: isDeepStrictEqual,
		},
	);

	get({
		configuration,
		revision,
		updatedAt,
	}: {
		configuration: StorageConfiguration;
		revision: string;
		updatedAt: string;
	}) {
		return this.#factory.get({
			configuration,
			revision,
			updatedAt,
		});
	}
}
