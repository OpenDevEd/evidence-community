// What the gate does with one request. Only while the library is flooded (./pressure.ts) does anyone get checked: a
// visitor with a valid pass (./pass.ts), someone signed in or a verified search crawler (./crawler.ts) goes through,
// and everyone else gets the Turnstile check, as a page for a page load and as a 503 for anything else. A 503 with
// Retry-After is also what Google asks a busy site to give its crawlers.
import { LIBRARY_CONFIG_HEALTH_PATH } from "../runtime-routing";

type GateRequest = {
	method: string;
	pathname: string;
	header: (name: string) => string | null;
};

type GateDeps = {
	flooded: boolean;
	/** Whether the visitor has a pass or a session, used no faster than a person browses, or is Openscholar's server. */
	known: boolean;
	/** Whether the visitor is a verified search crawler. */
	crawler: () => Promise<boolean>;
	/** Counts a request by a stranger, which is how a flood is noticed. */
	stranger: () => void;
	/** Counts a visitor checked, which keeps the gate on while a flood lasts. */
	checked: () => void;
};

type GateResult = "through" | "page" | "refused";

/**
 * Requests that are part of passing the check or of signing in, that the server makes to itself, or that Openscholar
 * makes: those routes ask for its credential where they need one.
 */
const EXEMPT = ["/api/shield/", "/api/auth/", "/api/openscholar/", "/api/v1/openscholar/", LIBRARY_CONFIG_HEALTH_PATH];

function exempt({ pathname, header }: GateRequest) {
	return EXEMPT.some((path) => pathname.startsWith(path)) || (pathname.startsWith("/api/redirects/") && header("x-redirect-lookup") === "1");
}

/** A page load can show the check. Data can only be refused. */
function checkFor(request: GateRequest): GateResult {
	const wantsPage = request.method === "GET" && (request.header("accept") ?? "").includes("text/html");
	return wantsPage ? "page" : "refused";
}

export async function decide(request: GateRequest, deps: GateDeps): Promise<GateResult> {
	if (deps.known || exempt(request)) return "through";
	deps.stranger();
	if (!deps.flooded || (await deps.crawler())) return "through";
	deps.checked();
	return checkFor(request);
}
