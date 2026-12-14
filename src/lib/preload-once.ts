import { preload, unstable_serialize, type Cache } from "swr";

/** SWR shares a preload until a component consumes it. After that, reuse its cached data. */
export function preloadOnce<Key extends string | readonly unknown[], Result>(cache: Cache, key: Key, load: (key: Key) => Promise<Result>) {
	const state = cache.get(unstable_serialize(key));
	if (state?.data !== undefined || state?.isValidating) return;
	return preload(key, load).catch(() => {
		/* The component handles failure when it opens. */
	});
}
