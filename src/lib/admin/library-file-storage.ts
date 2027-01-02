import { isDeepStrictEqual } from "node:util";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { RevisionAwareResourceFactory } from "@/lib/revision-aware-resource";
import { createFileStorage } from "./r2-file-storage";

type StorageConfiguration = LibraryServerConfig["services"]["storage"];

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
