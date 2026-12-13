"use client";

import useSWR from "swr";
import { CITATION_FORMATS, commonCitationStyle, type CitationStyle } from "@/lib/citation-formats";
import { loadCitationStyles } from "@/lib/citation-styles";
import { useLocalStorage } from "usehooks-ts";
import { useHydrated } from "./useHydrated";

/** Store the ID only so saved preferences use the current catalog and asset hashes. */
export function useCitationStyle() {
	const hydrated = useHydrated();
	const [storedId, setId] = useLocalStorage<string>("citation-style", CITATION_FORMATS[0].id);
	const id = hydrated ? storedId : CITATION_FORMATS[0].id;
	const common = commonCitationStyle(id);
	const { data, error, mutate } = useSWR(
		common ? null : "citation-styles",
		loadCitationStyles,
		{ revalidateOnFocus: false, revalidateIfStale: false },
	);
	const style: CitationStyle | undefined =
		common ??
		(data
			? (data.find((style) => style.id === id) ?? CITATION_FORMATS[0])
			: undefined);
	return {
		hydrated,
		style,
		setStyle: (next: CitationStyle) => setId(next.id),
		error,
		retry: () => {
			void mutate();
		},
	};
}
