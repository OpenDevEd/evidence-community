import "server-only";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { getLibraryConfig } from "@/config/library-config/server";
import { getDatabaseForConfig } from "@/db";

import { RevisionAwareFileStorageFactory } from "./library-file-storage";

const globalFileStorage = globalThis as typeof globalThis & {
	__evidenceLibraryFileStorageFactory?: RevisionAwareFileStorageFactory;
};

const fileStorageFactory =
	globalFileStorage.__evidenceLibraryFileStorageFactory ??
	new RevisionAwareFileStorageFactory();

globalFileStorage.__evidenceLibraryFileStorageFactory =
	fileStorageFactory;

/** The library's file storage, one client for as long as its configuration stands. */
export const getFileStorage = (config: LibraryServerConfig) =>
	fileStorageFactory.get({
		configuration: config.services.storage,
		revision: config.revision,
		updatedAt: config.updatedAt,
	});

export async function getNativeFileRuntime() {
	const config = await getLibraryConfig();
	return {
		config,
		db: await getDatabaseForConfig(config),
		storage: await getFileStorage(config),
	};
}
