import assert from "node:assert/strict";
import test from "node:test";
import { decide, type GateDeps, type GateRequest } from "./gate";
import { issuePass, passBudget, passKey, PASS_COOKIE, PASS_TTL_S } from "./pass";

const key = passKey({ AUTH_SECRET: "test-secret" })!;
const now = 1_800_000_000_000;

type RequestParts = { method: string; pathname: string; headers: Record<string, string>; cookies: Record<string, string> };

function request(overrides: Partial<RequestParts> = {}): GateRequest {
	const parts: RequestParts = { method: "GET", pathname: "/lib", headers: { accept: "text/html,application/xhtml+xml" }, cookies: {}, ...overrides };
	return { method: parts.method, pathname: parts.pathname, header: (name) => parts.headers[name] ?? null, cookie: (name) => parts.cookies[name] };
}

function deps(overrides: Partial<GateDeps> = {}) {
	let checked = 0;
	const value: GateDeps = {
		pressured: () => true,
		key,
		siteKey: "site-key",
		now: () => now,
		budget: passBudget(),
		signedIn: async (token) => token === "live-session",
		crawler: async (userAgent) => userAgent === "verified-crawler",
		checked: () => void checked++,
		...overrides,
	};
	return { value, checkedCount: () => checked };
}

test("nobody is checked while the server isn't under pressure", async () => {
	assert.equal(await decide(request(), deps({ pressured: () => false }).value), "through");
});

test("without Turnstile keys or a pass key the gate stays open, never locking people out", async () => {
	assert.equal(await decide(request(), deps({ siteKey: undefined }).value), "through");
	assert.equal(await decide(request(), deps({ key: null }).value), "through");
});

test("under pressure a page load without a pass gets the check page, and data or pictures a 503", async () => {
	const gate = deps();
	assert.equal(await decide(request(), gate.value), "page");
	assert.equal(await decide(request({ pathname: "/api/facets", headers: { accept: "application/json" } }), gate.value), "refused");
	assert.equal(await decide(request({ pathname: "/_next/image", headers: { accept: "image/avif,image/webp,*/*" } }), gate.value), "refused");
	assert.equal(await decide(request({ method: "POST", pathname: "/api/like" }), gate.value), "refused");
	assert.equal(gate.checkedCount(), 4);
});

test("a valid pass goes through, an expired, forged or foreign one doesn't", async () => {
	const pass = issuePass(key, now).value;
	assert.equal(await decide(request({ cookies: { [PASS_COOKIE]: pass } }), deps().value), "through");
	assert.equal(await decide(request({ cookies: { [PASS_COOKIE]: pass } }), deps({ now: () => now + (PASS_TTL_S + 1) * 1000 }).value), "page");
	const [payload] = pass.split(".");
	assert.equal(await decide(request({ cookies: { [PASS_COOKIE]: `${payload}.forged` } }), deps().value), "page");
	const foreign = issuePass(passKey({ AUTH_SECRET: "another-site" })!, now).value;
	assert.equal(await decide(request({ cookies: { [PASS_COOKIE]: foreign } }), deps().value), "page");
});

test("one pass used far beyond a person's pace is refused for the rest of the minute", async () => {
	const pass = issuePass(key, now).value;
	const gate = deps({ budget: passBudget(3) });
	const results = [];
	for (let index = 0; index < 5; index++) results.push(await decide(request({ cookies: { [PASS_COOKIE]: pass } }), gate.value));
	assert.deepEqual(results, ["through", "through", "through", "page", "page"]);
	assert.equal(await decide(request({ cookies: { [PASS_COOKIE]: pass } }), { ...gate.value, now: () => now + 60_000 }), "through");
});

test("a signed-in person goes through, a made-up session cookie doesn't", async () => {
	assert.equal(await decide(request({ cookies: { "__Secure-authjs.session-token": "live-session" } }), deps().value), "through");
	assert.equal(await decide(request({ cookies: { "authjs.session-token": "live-session" } }), deps().value), "through");
	assert.equal(await decide(request({ cookies: { "__Secure-authjs.session-token": "made-up" } }), deps().value), "page");
});

test("passing the check, and the site's own redirect lookups, are never checked", async () => {
	assert.equal(await decide(request({ method: "POST", pathname: "/api/shield/verify" }), deps().value), "through");
	assert.equal(await decide(request({ pathname: "/api/redirects/old-note", headers: { "x-redirect-lookup": "1" } }), deps().value), "through");
	assert.equal(await decide(request({ pathname: "/api/redirects/old-note", headers: {} }), deps().value), "refused");
});

test("a verified search crawler goes through while the gate is on, a pretend one is checked", async () => {
	const crawler = await decide(request({ headers: { accept: "text/html", "user-agent": "verified-crawler" } }), deps().value);
	assert.equal(crawler, "through");
	const pretend = deps();
	assert.equal(await decide(request({ headers: { accept: "text/html", "user-agent": "Googlebot/2.1" } }), pretend.value), "page");
	assert.equal(pretend.checkedCount(), 1);
});
