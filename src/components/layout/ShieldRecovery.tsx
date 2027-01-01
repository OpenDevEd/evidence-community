"use client";

import { useEffect } from "react";

const RELOADED_AT = "el-shield-reloaded-at";

/** Next's router requests carry this header. A failed navigation already becomes a full page load, and a failed prefetch
 * is dropped, so the router handles the gate itself. */
const isRouterRequest = (input: RequestInfo | URL, init?: RequestInit) =>
	new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).has("rsc");

/** A same-origin data request the gate answered with its check. */
const isGateCheck = (response: Response, input: RequestInfo | URL, init?: RequestInit) =>
	response.status === 503 && response.headers.get("x-shield") === "check" && !isRouterRequest(input, init) && new URL(response.url, location.href).origin === location.origin;

/** Reloads into the check, at most once a minute. */
function reloadOnce() {
	if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT) ?? 0) <= 60_000) return;
	sessionStorage.setItem(RELOADED_AT, String(Date.now()));
	location.reload();
}

/**
 * A page opened before the site came under pressure fetches its data without a pass, and the gate answers 503 with
 * `X-Shield: check` (lib/shield). Reloading shows the check, after which the page works again. Router requests are left
 * to Next (see above), so a prefetch never reloads a page someone is reading. At most once a minute, so a check that
 * keeps failing can't loop.
 */
export default function ShieldRecovery() {
	useEffect(() => {
		const original = window.fetch;
		window.fetch = async (input, init) => {
			const response = await original(input, init);
			if (isGateCheck(response, input, init)) reloadOnce();
			return response;
		};
		return () => {
			window.fetch = original;
		};
	}, []);
	return null;
}
