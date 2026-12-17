// What the gate does with one request. Only while the server is under pressure (./pressure.ts) does anyone get
// checked: a visitor with a valid pass (./pass.ts), a real signed-in session or a verified search crawler
// (./crawler.ts) goes through, and everyone else gets
// the Turnstile check, as a page for a page load and as a 503 for anything else. A 503 with Retry-After is also what
// Google asks a busy site to give its crawlers.
import { PASS_COOKIE, readPass, type passBudget } from "./pass";

export type GateRequest = {
	method: string;
	pathname: string;
	header: (name: string) => string | null;
	cookie: (name: string) => string | undefined;
};

export type GateDeps = {
	pressured: () => boolean;
	key: Buffer | null;
	siteKey: string | undefined;
	now: () => number;
	budget: ReturnType<typeof passBudget>;
	/** Whether a session token belongs to a signed-in person right now. */
	signedIn: (token: string) => Promise<boolean>;
	/** Whether a visitor with this user agent is a verified search crawler. */
	crawler: (userAgent: string | null) => Promise<boolean>;
	/** Counts a visitor checked, which keeps the pressure on while a flood lasts. */
	checked: () => void;
};

export type GateResult = "through" | "page" | "refused";

/** next-auth's session cookie, on plain http and on https. */
const SESSION_COOKIES = ["__Secure-authjs.session-token", "authjs.session-token"];

/** Requests that are part of passing the check, or that the site makes to itself. */
function exempt(request: GateRequest) {
	if (request.pathname.startsWith("/api/shield/")) return true;
	return request.pathname.startsWith("/api/redirects/") && request.header("x-redirect-lookup") === "1";
}

/** A page load can show the check; data and pictures can only be refused. */
function checkFor(request: GateRequest): GateResult {
	const wantsPage = request.method === "GET" && (request.header("accept") ?? "").includes("text/html");
	return wantsPage ? "page" : "refused";
}

/** Nobody is checked unless the server is under pressure and the check is set up. */
const checking = (request: GateRequest, deps: GateDeps): deps is GateDeps & { key: Buffer } =>
	deps.pressured() && !!deps.key && !!deps.siteKey && !exempt(request);

function hasPass(request: GateRequest, deps: GateDeps & { key: Buffer }) {
	const pass = readPass(deps.key, request.cookie(PASS_COOKIE), deps.now());
	return !!pass && deps.budget.use(pass.id, deps.now());
}

async function hasSession(request: GateRequest, deps: GateDeps) {
	const tokens = SESSION_COOKIES.map((name) => request.cookie(name)).filter((token): token is string => !!token);
	for (const token of tokens) if (await deps.signedIn(token)) return true;
	return false;
}

async function admitted(request: GateRequest, deps: GateDeps & { key: Buffer }) {
	return hasPass(request, deps) || (await hasSession(request, deps)) || deps.crawler(request.header("user-agent"));
}

export async function decide(request: GateRequest, deps: GateDeps): Promise<GateResult> {
	if (!checking(request, deps) || (await admitted(request, deps))) return "through";
	deps.checked();
	return checkFor(request);
}
