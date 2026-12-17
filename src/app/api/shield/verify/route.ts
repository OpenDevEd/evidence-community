import { NextResponse, type NextRequest } from "next/server";
import { countPass } from "@/lib/shield";
import { issuePass, passKey, PASS_COOKIE, PASS_TTL_S } from "@/lib/shield/pass";
import { verifyTurnstile } from "@/lib/shield/turnstile";

const NO_STORE = { "Cache-Control": "no-store" };

const failure = (code: string, status: number) => NextResponse.json({ error: { code } }, { status, headers: NO_STORE });

function settings() {
	const key = passKey();
	const secret = process.env.SHIELD_TURNSTILE_SECRET_KEY;
	return key && secret ? { key, secret } : null;
}

const validToken = (token: unknown): token is string => typeof token === "string" && token.length > 0 && token.length <= 2048;

async function tokenOf(request: NextRequest) {
	const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
	const token = body?.token;
	return validToken(token) ? token : null;
}

const isHttps = (request: NextRequest) => request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";

const visitorIp = (request: NextRequest) => request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip");

function grantPass(request: NextRequest, key: Buffer) {
	const pass = issuePass(key, Date.now());
	countPass();
	const response = new NextResponse(null, { status: 204, headers: NO_STORE });
	response.cookies.set({ name: PASS_COOKIE, value: pass.value, httpOnly: true, sameSite: "lax", secure: isHttps(request), path: "/", maxAge: PASS_TTL_S });
	return response;
}

/** Turns a Turnstile answer from the check page into a pass. */
export async function POST(request: NextRequest) {
	const setup = settings();
	if (!setup) return failure("NOT_CONFIGURED", 503);
	const token = await tokenOf(request);
	if (!token) return failure("BAD_TOKEN", 400);
	const verdict = await verifyTurnstile(setup.secret, token, visitorIp(request));
	if (!verdict.success) {
		console.log(JSON.stringify({ event: "shield-check-failed", errors: verdict.errors }));
		return failure("CHECK_FAILED", 403);
	}
	return grantPass(request, setup.key);
}
