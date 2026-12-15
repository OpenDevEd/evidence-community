"use client";

import useSWR, { useSWRConfig } from "swr";

import { useReaderAccount } from "@/components/layout/navbar/ReaderSession";
import { isCollectionsKey, readerKeys } from "@/lib/readers/collection-pages";
import { fetcher } from "@/lib/utils";

type ReaderData = { bookmarks: Record<string, string> };

/** After a change, reload the reader's bookmarks and the record and collection lists already shown. */
function useReaderLists() {
	const reader = useReaderAccount();
	const bookmarks = reader ? readerKeys(reader.id).bookmarks : null;
	const { mutate } = useSWRConfig();
	const refresh = () => mutate((key) => (typeof key === "string" && (key === bookmarks || key.startsWith("/user/items/"))) || isCollectionsKey(key));
	return { bookmarks, refresh };
}

export function useRefreshReaderData() {
	return useReaderLists().refresh;
}

/** Only bookmark buttons and the profile need to subscribe to these marks. The session decides whose data the server sends. */
export function useReaderData() {
	const { bookmarks, refresh } = useReaderLists();
	const { data } = useSWR<ReaderData>(bookmarks, fetcher, { revalidateOnFocus: false });
	return { data, refresh };
}
