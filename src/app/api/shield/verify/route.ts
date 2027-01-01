import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getLibraryConfig } from "@/config/library-config/server";
import { clientIp } from "@/lib/client-ip";
import { getExternalRequestOrigin } from "@/lib/runtime-routing";
import { countPass } from "@/lib/shield";
import { issuePass, PASS_COOKIE, PASS_TTL_S, passKey, readPass } from "@/lib/shield/pass";
import { verifyTurnstile } from "@/lib/shield/turnstile";

const NO_STORE = { "Cache-Control": "no-store" };
const answerSchema = z.object({ token: z.string().min(1).max(2_048) });

const failure = (code: string, status: number) => NextResponse.json({ error: { code } }, { status, headers: NO_STORE });

function grantPass(request: NextRequest, secret: string) {
	countPass();
	const response = new NextResponse(null, { status: 204, headers: NO_STORE });
	const secure = getExternalRequestOrigin(request.nextUrl, request.headers)?.startsWith("https://") ?? false;
	response.cookies.set({ name: PASS_COOKIE, value: issuePass(passKey(secret), Date.now()).value, httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: PASS_TTL_S });
	return response;
}

/** Whether the browser kept its pass, which the check page asks before it reloads. */
export async function GET(request: NextRequest) {
	const { authentication } = await getLibraryConfig();
	const pass = readPass(passKey(authentication.secret), request.cookies.get(PASS_COOKIE)?.value, Date.now());
	return pass ? new NextResponse(null, { status: 204, headers: NO_STORE }) : failure("NO_PASS", 403);
}

/** Turns a Turnstile answer from the check page into a pass. */
export async function POST(request: NextRequest) {
	const { authentication, services } = await getLibraryConfig();
	if (!services.turnstile) return failure("NOT_CONFIGURED", 503);
	const answer = answerSchema.safeParse(await request.json().catch(() => null));
	if (!answer.success) return failure("BAD_TOKEN", 400);
	const verdict = await verifyTurnstile(services.turnstile.secretKey, answer.data.token, clientIp(request.headers));
	if (!verdict.success) {
		console.log(JSON.stringify({ event: "shield-check-failed", errors: verdict.errors }));
		return failure("CHECK_FAILED", 403);
	}
	return grantPass(request, authentication.secret);
}
