import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Runs `fn` once the calls stop coming. Pause keeps the pending arguments for an explicit flush, which says whether
 * there were any. Cancel also forgets them.
 */
export function useDebounce(
	fn: (...args: any[]) => void,
	delay: number,
): [
	run: (...args: any[]) => void,
	pause: () => void,
	cancel: () => void,
	flush: () => boolean,
] {
	const timeoutRef = useRef<NodeJS.Timeout | null>(null);
	const waiting = useRef<any[] | null>(null);
	const fnRef = useRef(fn);

	useLayoutEffect(() => {
		fnRef.current = fn;
	}, [fn]);

	const run = useCallback(
		(...args: any[]) => {
			if (timeoutRef.current) clearTimeout(timeoutRef.current);
			waiting.current = args;
			timeoutRef.current = setTimeout(() => {
				timeoutRef.current = null;
				waiting.current = null;
				fnRef.current(...args);
			}, delay);
		},
		[delay],
	);

	const pause = useCallback(() => {
		if (timeoutRef.current) clearTimeout(timeoutRef.current);
		timeoutRef.current = null;
	}, []);

	const cancel = useCallback(() => {
		pause();
		waiting.current = null;
	}, [pause]);

	const flush = useCallback(() => {
		const args = waiting.current;
		cancel();
		if (args) fnRef.current(...args);
		return Boolean(args);
	}, [cancel]);

	return [run, pause, cancel, flush];
}

/** The value as it was once it stopped changing for `delay` ms: a search box's text, sent once typing pauses. */
export function useDebouncedValue<Value>(value: Value, delay: number) {
	const [debounced, setDebounced] = useState(value);
	// The timer is the outside system: it fires after the last change, and a newer change cancels it.
	useEffect(() => {
		const timeout = window.setTimeout(() => setDebounced(value), delay);
		return () => window.clearTimeout(timeout);
	}, [delay, value]);
	return debounced;
}
