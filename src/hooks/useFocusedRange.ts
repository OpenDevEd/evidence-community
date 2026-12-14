import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";
import { useCallback } from "react";

/** Keep keyboard focus mounted outside the viewport, including its next target during a move. */
export function useFocusedRange(active: number, pending = -1) {
	return useCallback(
		(range: Range) => {
			const indexes = defaultRangeExtractor(range);
			const count = indexes.length;
			for (const index of [active, pending]) {
				if (index >= 0 && !indexes.includes(index)) indexes.push(index);
			}
			return indexes.length === count ? indexes : indexes.sort((a, b) => a - b);
		},
		[active, pending],
	);
}
