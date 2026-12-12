import type { LibraryPublicConfig } from "./schema";

export type LibraryFeatures = LibraryPublicConfig["features"];
export type LibraryFeatureId = keyof LibraryFeatures;

export function isLibraryFeatureEnabled(
	features: LibraryFeatures,
	feature: LibraryFeatureId,
) {
	return features[feature];
}

/** The destination of the library root, including when the listing is its home. */
export function libraryStartPath(features: LibraryFeatures) {
	return isLibraryFeatureEnabled(features, "homePage") ? "/" : "/lib";
}
