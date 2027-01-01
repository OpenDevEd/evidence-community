import { makeSignature } from "better-auth/crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { issuePass, passBudget, PASS_COOKIE, PASS_TTL_S, passKey } from "@/lib/shield/pass";

const SECRET = "a-library-secret-of-some-length-0123456789";
const config = { authentication: { secret: SECRET }, services: { turnstile: { siteKey: "site-key", secretKey: "secret-key" } } } as unknown as LibraryServerConfig;
const SHIELD = Symbol.for("evidence-library.shield");

/** Asks the gate about one request while it is on: null is let through. */
async function ask(path: string, { accept = "text/html", cookies = {}, headers = {}, method = "GET" }: { accept?: string; cookies?: Record<string, string>; headers?: Record<string, string>; method?: string } = {}, given = config) {
	const { shieldGate } = await import("@/lib/shield");
	const cookie = Object.entries(cookies).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
	return shieldGate(new NextRequest(`https://library.test${path}`, { method, headers: { accept, ...(cookie && { cookie }), ...headers } }), given);
}

beforeEach(() => vi.stubEnv("SHIELD_MODE", "on"));
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
	delete (globalThis as Record<symbol, unknown>)[SHIELD];
});

describe("the gate while a library is flooded", () => {
	it("shows a page load the check and refuses data, and search engines are told to come back", async () => {
		const page = await ask("/lib");
		expect([page?.status, page?.headers.get("retry-after"), page?.headers.get("content-type")]).toEqual([503, "30", "text/html; charset=utf-8"]);
		expect(await page?.text()).toContain('data-sitekey="site-key"');
		const data = await ask("/api/facets", { accept: "application/json" });
		expect([data?.status, data?.headers.get("x-shield")]).toEqual([503, "check"]);
	});

	it("checks nobody without Turnstile's keys, nor while the library is calm", async () => {
		expect(await ask("/lib", {}, { ...config, services: {} } as LibraryServerConfig)).toBeNull();
		vi.stubEnv("SHIELD_MODE", "off");
		expect(await ask("/lib")).toBeNull();
	});

	it("lets a pass through until it expires, and not a forged one or another library's", async () => {
		const pass = issuePass(passKey(SECRET), Date.now()).value;
		expect(await ask("/lib", { cookies: { [PASS_COOKIE]: pass } })).toBeNull();
		expect(await ask("/lib", { cookies: { [PASS_COOKIE]: `${pass.split(".")[0]}.forged` } })).not.toBeNull();
		expect(await ask("/lib", { cookies: { [PASS_COOKIE]: issuePass(passKey("another"), Date.now()).value } })).not.toBeNull();
		expect(await ask("/lib", { cookies: { [PASS_COOKIE]: issuePass(passKey(SECRET), Date.now() - (PASS_TTL_S + 1) * 1000).value } })).not.toBeNull();
	});

	it("lets someone signed in through, by the cookie Better Auth signs, and not a made-up session", async () => {
		const name = "__Secure-evidence-library.session_token";
		expect(await ask("/lib", { cookies: { [name]: `token.${await makeSignature("token", SECRET)}` } })).toBeNull();
		expect(await ask("/lib", { cookies: { [name]: `token.${await makeSignature("token", "another")}` } })).not.toBeNull();
		expect(await ask("/lib", { cookies: { [name]: "token" } })).not.toBeNull();
	});

	it("never stands in the way of the check, signing in, the health check or Openscholar", async () => {
		for (const path of ["/api/shield/verify", "/api/auth/callback/openscholar", "/api/library-config/health", "/api/openscholar/configuration", "/api/v1/openscholar/papers"]) expect(await ask(path), path).toBeNull();
		expect(await ask("/api/redirects/old-note", { headers: { "x-redirect-lookup": "1" } })).toBeNull();
		expect(await ask("/api/redirects/old-note")).not.toBeNull();
	});
});

it("one pass used far beyond a person's pace is refused for the rest of the minute", () => {
	const budget = passBudget(2);
	expect([0, 1, 2, 60_000].map((now) => budget.use("pass", now))).toEqual([true, true, false, true]);
});
