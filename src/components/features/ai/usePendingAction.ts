"use client";

import { useCallback, useRef } from "react";

/** Keep one early click until its controls mount. Never forward it to a different model, record or list. */
export function usePendingAction<T>(scope: string) {
	const target = useRef<T | null>(null);
	const waiting = useRef<{ scope: string; run: (controls: T) => void } | null>(null);
	const connect = useCallback((controls: T | null) => {
		target.current = controls;
		if (!controls || !waiting.current) return;
		const pending = waiting.current;
		waiting.current = null;
		if (pending.scope === scope) pending.run(controls);
	}, [scope]);
	const dispatch = (run: (controls: T) => void) => {
		if (target.current) run(target.current);
		else if (waiting.current?.scope !== scope) waiting.current = { scope, run };
	};
	return { connect, dispatch };
}
