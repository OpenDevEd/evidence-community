// The gate as the proxy runs it: one per server process, kept on globalThis so the proxy and the route handlers share
// it. Every second it reads Node's event-loop delay (perf_hooks) and steps the pressure state (./pressure.ts).
import { monitorEventLoopDelay } from "node:perf_hooks";
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "../client-ip";
import { claimedCrawler, verifyCrawler } from "./crawler";
import { decide, type GateDeps, type GateRequest } from "./gate";
import { passBudget, passKey } from "./pass";
import { initialPressure, pressureConfig, stepPressure, type PressureConfig, type PressureState } from "./pressure";
import { CHALLENGE_CSP, CHALLENGE_RETRY_AFTER_S, challengePage } from "./challenge-page";

type Shield = {
	config: PressureConfig;
	state: PressureState;
	checkedThisSecond: number;
	/** What happened since the last summary line, for the logs. */
	minute: { checked: number; passes: number; maxDelayMs: number };
	budget: ReturnType<typeof passBudget>;
	sessions: Map<string, { ok: boolean; until: number }>;
	/** Crawler verdicts by address. Lookups are slow, so each address is looked up once a day. */
	crawlers: Map<string, { ok: boolean; until: number }>;
};

const SHIELD = Symbol.for("evidence-library.shield");
const holder = globalThis as unknown as Record<symbol, Shield | undefined>;

const log = (event: string, fields: Record<string, unknown>) => console.log(JSON.stringify({ event, ...fields }));

/** Starts the session and crawler memories over once they grow large. */
function trimMemories(shield: Shield) {
	for (const memory of [shield.sessions, shield.crawlers]) if (memory.size > 5_000) memory.clear();
}

/** Logs the minute while the gate is on or checked anyone, and keeps the memories small. */
function endMinute(shield: Shield) {
	if (shield.state.on || shield.minute.checked) log("shield-minute", { on: shield.state.on, ...shield.minute });
	shield.minute = { checked: 0, passes: 0, maxDelayMs: 0 };
	trimMemories(shield);
}

function start(): Shield {
	const config = pressureConfig();
	const shield: Shield = {
		config,
		state: initialPressure(Date.now(), config.mode),
		checkedThisSecond: 0,
		minute: { checked: 0, passes: 0, maxDelayMs: 0 },
		budget: passBudget(),
		sessions: new Map(),
		crawlers: new Map(),
	};
	const delay = monitorEventLoopDelay({ resolution: 10 });
	delay.enable();
	let seconds = 0;
	setInterval(() => {
		const delayMs = Math.round(delay.percentile(99) / 1e6);
		delay.reset();
		const { state, change } = stepPressure(shield.state, delayMs, shield.checkedThisSecond, shield.config, Date.now());
		shield.state = state;
		shield.minute.maxDelayMs = Math.max(shield.minute.maxDelayMs, delayMs);
		shield.checkedThisSecond = 0;
		if (change) log(`shield-pressure-${change}`, { delayMs, mode: shield.config.mode, recentDelaysMs: state.delays.slice(-10) });
		if (++seconds % 60 === 0) endMinute(shield);
	}, 1_000).unref();
	if (!passKey() || !process.env.SHIELD_TURNSTILE_SITE_KEY || !process.env.SHIELD_TURNSTILE_SECRET_KEY) {
		log("shield-not-configured", { passKey: !!passKey(), siteKey: !!process.env.SHIELD_TURNSTILE_SITE_KEY, secretKey: !!process.env.SHIELD_TURNSTILE_SECRET_KEY });
	}
	log("shield-started", { ...shield.config });
	return shield;
}

export function shield(): Shield {
	return (holder[SHIELD] ??= start());
}

/** Counts a pass handed out, for the logs. */
export function countPass() {
	shield().minute.passes++;
}

/** When a session token's session ends, in milliseconds; 0 when there is none. Gives up after half a second. */
async function sessionExpiry(token: string): Promise<number> {
	const [{ db }, { sessions: table }, { eq }] = await Promise.all([import("@/db"), import("@/db/schema/tables/user"), import("drizzle-orm")]);
	const read = db.select({ expires: table.expires }).from(table).where(eq(table.sessionToken, token)).limit(1);
	const rows = await Promise.race([read, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 500))]);
	return rows[0]?.expires?.getTime() ?? 0;
}

function remembered(token: string, now: number): boolean | undefined {
	const known = shield().sessions.get(token);
	return known && known.until > now ? known.ok : undefined;
}

/** Remembers the answer for five minutes, or until the session ends. A failed read is not remembered. */
function remember(token: string, expires: number, now: number) {
	const ok = expires > now;
	shield().sessions.set(token, { ok, until: Math.min(now + 5 * 60_000, ok ? expires : Infinity) });
	return ok;
}

/** Whether a session token is a live session. A slow or failed read counts as no. */
async function signedIn(token: string): Promise<boolean> {
	const now = Date.now();
	const known = remembered(token, now);
	if (known !== undefined) return known;
	if (token.length > 256) return false;
	const expires = await sessionExpiry(token).catch(() => null);
	return expires === null ? false : remember(token, expires, now);
}

/** A crawler stays verified for a day. A "no" is kept for an hour, so a DNS failure doesn't shut Googlebot out for long. */
const CRAWLER_MEMORY_MS = { yes: 24 * 60 * 60_000, no: 60 * 60_000 };

function rememberedCrawler(ip: string): boolean | undefined {
	const known = shield().crawlers.get(ip);
	return known && known.until > Date.now() ? known.ok : undefined;
}

async function lookUpCrawler(ip: string, domains: string[], userAgent: string | null) {
	const ok = await verifyCrawler(ip, domains);
	shield().crawlers.set(ip, { ok, until: Date.now() + CRAWLER_MEMORY_MS[ok ? "yes" : "no"] });
	log(ok ? "shield-crawler-verified" : "shield-crawler-unverified", { ip, userAgent });
	return ok;
}

/** Whether the visitor is a search crawler verified by DNS, remembered per address. */
async function verifiedCrawler(request: GateRequest, userAgent: string | null): Promise<boolean> {
	const domains = claimedCrawler(userAgent);
	const ip = clientIp(request.header);
	if (!domains || !ip) return false;
	return rememberedCrawler(ip) ?? lookUpCrawler(ip, domains, userAgent);
}

/** The gate's response for this request, or null to let it through. */
export async function shieldGate(request: NextRequest): Promise<NextResponse | null> {
	const current = shield();
	const gateRequest: GateRequest = {
		method: request.method,
		pathname: request.nextUrl.pathname,
		header: (name) => request.headers.get(name),
		cookie: (name) => request.cookies.get(name)?.value,
	};
	const deps: GateDeps = {
		pressured: () => current.state.on,
		key: passKey(),
		siteKey: process.env.SHIELD_TURNSTILE_SITE_KEY,
		now: Date.now,
		budget: current.budget,
		signedIn,
		crawler: (userAgent) => verifiedCrawler(gateRequest, userAgent),
		checked: () => {
			current.checkedThisSecond++;
			current.minute.checked++;
		},
	};
	const result = await decide(gateRequest, deps);
	if (result === "through") return null;
	const headers = {
		"Cache-Control": "no-store",
		"Retry-After": String(CHALLENGE_RETRY_AFTER_S),
		"X-Shield": "check",
		"X-Robots-Tag": "noindex, nofollow",
	};
	if (result === "page") {
		return new NextResponse(challengePage(deps.siteKey!), {
			status: 503,
			headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CHALLENGE_CSP, "Referrer-Policy": "same-origin" },
		});
	}
	return NextResponse.json(
		{ error: { code: "CHECK_REQUIRED", message: "This site is very busy. Reload the page to continue." } },
		{ status: 503, headers },
	);
}
