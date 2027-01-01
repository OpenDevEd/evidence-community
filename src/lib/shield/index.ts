// The gate as the proxy runs it: one per server process, kept on globalThis so the proxy and the route handler share it.
// Every second it reads Node's event-loop delay (perf_hooks) and steps the pressure state (./pressure.ts).
import { monitorEventLoopDelay } from "node:perf_hooks";
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

import type { LibraryServerConfig } from "@/config/library-config/schema";
import { clientIp } from "../client-ip";
import { CHALLENGE_CSP, CHALLENGE_RETRY_AFTER_S, challengePage } from "./challenge-page";
import { claimedCrawler, verifyCrawler } from "./crawler";
import { decide } from "./gate";
import { BUDGET_PER_MINUTE, fromOpenScholar, OPENSCHOLAR_HEADER, PASS_COOKIE, passBudget, passKey, readPass, signedSession } from "./pass";
import { initialPressure, pressureConfig, stepPressure, type PressureState } from "./pressure";

type Shield = {
	state: PressureState;
	second: { checked: number; strangers: number };
	/** What happened since the last summary line, for the logs. */
	minute: { checked: number; strangers: number; passes: number; maxDelayMs: number };
	budget: ReturnType<typeof passBudget>;
	/** Crawler verdicts by address, oldest first, at most `CRAWLERS_REMEMBERED`. Lookups are slow. */
	crawlers: Map<string, { ok: Promise<boolean>; until: number }>;
};

const SHIELD = Symbol.for("evidence-library.shield");
const holder = globalThis as unknown as Record<symbol, Shield | undefined>;

const log = (event: string, fields: Record<string, unknown>) => console.log(JSON.stringify({ event, ...fields }));

const emptyMinute = () => ({ checked: 0, strangers: 0, passes: 0, maxDelayMs: 0 });

/** Logs the minute while the gate is on. */
function endMinute(shield: Shield) {
	if (shield.state.on) log("shield-minute", shield.minute);
	shield.minute = emptyMinute();
}

function start(): Shield {
	const config = pressureConfig();
	const shield: Shield = {
		state: initialPressure(Date.now(), config.mode),
		second: { checked: 0, strangers: 0 },
		minute: emptyMinute(),
		budget: passBudget(),
		crawlers: new Map(),
	};
	const delay = monitorEventLoopDelay({ resolution: 10 });
	delay.enable();
	let seconds = 0;
	setInterval(() => {
		const delayMs = Math.round(delay.percentile(99) / 1e6);
		delay.reset();
		const { state, change } = stepPressure(shield.state, { delayMs, ...shield.second }, config, Date.now());
		shield.state = state;
		shield.minute.maxDelayMs = Math.max(shield.minute.maxDelayMs, delayMs);
		shield.second = { checked: 0, strangers: 0 };
		if (change) log(`shield-${change}`, { recentDelaysMs: state.delays.slice(-10), strangersInWindow: state.strangers.reduce((sum, count) => sum + count, 0) });
		if (++seconds % 60 === 0) endMinute(shield);
	}, 1_000).unref();
	return shield;
}

const shield = () => (holder[SHIELD] ??= start());

/** Counts a pass handed out, for the logs. */
export function countPass() {
	shield().minute.passes++;
}

const HOUR_MS = 60 * 60_000;
const CRAWLERS_REMEMBERED = 5_000;

async function lookUpCrawler(ip: string, domains: string[], userAgent: string | null) {
	const ok = await verifyCrawler(ip, domains);
	log(ok ? "shield-crawler-verified" : "shield-crawler-unverified", { ip, userAgent });
	return ok;
}

/**
 * Whether the visitor is a search crawler verified by DNS, remembered per address while its first lookup still runs. A
 * crawler stays verified for a day. A "no" is kept for an hour, so a DNS failure doesn't shut Googlebot out for long.
 */
async function verifiedCrawler(request: NextRequest): Promise<boolean> {
	const userAgent = request.headers.get("user-agent");
	const domains = claimedCrawler(userAgent);
	const ip = clientIp(request.headers);
	if (!domains || !ip) return false;
	const { crawlers } = shield();
	const known = crawlers.get(ip);
	if (known && known.until > Date.now()) return known.ok;
	const verdict = { ok: lookUpCrawler(ip, domains, userAgent), until: Date.now() + HOUR_MS };
	const [oldest] = crawlers.keys();
	if (crawlers.size >= CRAWLERS_REMEMBERED) crawlers.delete(oldest);
	crawlers.set(ip, verdict);
	const ok = await verdict.ok;
	if (ok) verdict.until = Date.now() + 24 * HOUR_MS;
	return ok;
}

/** Whether the visitor is signed in or holds a pass, and uses it no faster than a person does. */
function isKnown(request: NextRequest, secret: string) {
	const { budget } = shield();
	const session = signedSession(secret, getSessionCookie(request, { cookiePrefix: "evidence-library" }) ?? undefined);
	if (session) return budget.use(session, BUDGET_PER_MINUTE.session, Date.now());
	const pass = readPass(passKey(secret), request.cookies.get(PASS_COOKIE)?.value, Date.now());
	return !!pass && budget.use(pass.id, BUDGET_PER_MINUTE.pass, Date.now());
}

/** The gate's response for this request, or null to let it through. */
export async function shieldGate(request: NextRequest, config: LibraryServerConfig): Promise<NextResponse | null> {
	const { turnstile } = config.services;
	if (!turnstile) return null;
	const current = shield();
	const result = await decide(
		{ method: request.method, pathname: request.nextUrl.pathname, header: (name) => request.headers.get(name) },
		{
			flooded: current.state.on,
			known: fromOpenScholar(turnstile.secretKey, request.headers.get(OPENSCHOLAR_HEADER)) || isKnown(request, config.authentication.secret),
			crawler: () => verifiedCrawler(request),
			stranger: () => {
				current.second.strangers++;
				current.minute.strangers++;
			},
			checked: () => {
				current.second.checked++;
				current.minute.checked++;
			},
		},
	);
	if (result === "through") return null;
	const headers = {
		"Cache-Control": "no-store",
		"Retry-After": String(CHALLENGE_RETRY_AFTER_S),
		"X-Shield": "check",
		"X-Robots-Tag": "noindex, nofollow",
	};
	if (result === "page") {
		return new NextResponse(challengePage(turnstile.siteKey), {
			status: 503,
			headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CHALLENGE_CSP, "Referrer-Policy": "same-origin" },
		});
	}
	return NextResponse.json({ error: { code: "CHECK_REQUIRED", message: "This site is very busy. Reload the page to continue." } }, { status: 503, headers });
}
