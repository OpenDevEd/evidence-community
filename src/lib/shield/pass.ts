// The pass a visitor earns by passing the Turnstile check: a signed cookie, so checking it costs no lookup.
// Each pass has its own id, and a pass used far more often than a person browses (`BUDGET_PER_MINUTE`) is
// refused, so one solved check can't be shared across a bot farm.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const PASS_COOKIE = "el_pass";
export const PASS_TTL_S = 12 * 60 * 60;

type PassClaims = { id: string; exp: number };

const encode = (value: string) => Buffer.from(value).toString("base64url");

/** The key passes are signed with, made from the library's sign-in secret. */
export function passKey(secret: string): Buffer {
	return createHmac("sha256", secret).update("evidence-library-shield-pass-v1").digest();
}

const sign = (key: Buffer, payload: string) => createHmac("sha256", key).update(payload).digest("base64url");

export function issuePass(key: Buffer, now: number): { value: string; claims: PassClaims } {
	const claims = { id: randomBytes(16).toString("base64url"), exp: Math.floor(now / 1000) + PASS_TTL_S };
	const payload = encode(JSON.stringify(claims));
	return { value: `${payload}.${sign(key, payload)}`, claims };
}

const readable = (value: string | undefined): value is string => !!value && value.length <= 512;

function sameSignature(expected: string, given: string) {
	const a = Buffer.from(expected);
	const b = Buffer.from(given);
	return a.length === b.length && timingSafeEqual(a, b);
}

/** The payload when the value is `payload.signature` signed with this key; null otherwise. */
function signedPayload(key: Buffer, value: string): string | null {
	const [payload, signature, ...rest] = value.split(".");
	if (rest.length || !signature) return null;
	return sameSignature(sign(key, payload), signature) ? payload : null;
}

function claimsOf(payload: string): PassClaims | null {
	try {
		const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as Partial<PassClaims>;
		return typeof claims.id === "string" && typeof claims.exp === "number" ? { id: claims.id, exp: claims.exp } : null;
	} catch {
		return null;
	}
}

const unexpired = (claims: PassClaims | null, now: number) => (claims && claims.exp * 1000 > now ? claims : null);

/** The pass's claims when it is ours, intact and not expired; null otherwise. */
export function readPass(key: Buffer, value: string | undefined, now: number): PassClaims | null {
	const payload = readable(value) ? signedPayload(key, value) : null;
	return unexpired(payload ? claimsOf(payload) : null, now);
}

/**
 * The session token in a signed session cookie, or null when the library didn't sign it. Better Auth signs the cookie as
 * `token.signature`, an HMAC with the library's secret, so telling a real one costs no lookup. A session that has ended
 * still passes here: it was a person's, and nothing but this check reads the answer.
 */
export function signedSession(secret: string, cookie: string | undefined): string | null {
	const end = cookie?.lastIndexOf(".") ?? -1;
	if (!cookie || end < 1 || cookie.length > 512) return null;
	const token = cookie.slice(0, end);
	return sameSignature(createHmac("sha256", secret).update(token).digest("base64"), cookie.slice(end + 1)) ? token : null;
}

/** What Openscholar's servers send as `OPENSCHOLAR_HEADER`: both sides make it from the widget's secret key. */
export const OPENSCHOLAR_HEADER = "x-openscholar-server";

/** Whether Openscholar's own server sent the request. It reads the library's public pages and has no browser to check. */
export function fromOpenScholar(turnstileSecret: string, given: string | null): boolean {
	return !!given && given.length <= 128 && sameSignature(createHmac("sha256", turnstileSecret).update("evidence-library-shield-openscholar-v1").digest("base64url"), given);
}

/**
 * Requests one pass may make in a minute: a page with its data and pictures is a few dozen. Someone signed in may make
 * more, as an admin's work does, but not without end, or one account could carry a crawler.
 */
export const BUDGET_PER_MINUTE = { pass: 600, session: 3_000 };

/** Counts each visitor's requests per minute. `use` says whether this one is still within their limit. */
export function passBudget() {
	let minute = -1;
	let counts = new Map<string, number>();
	return {
		use(id: string, limit: number, now: number) {
			const current = Math.floor(now / 60_000);
			if (current !== minute) {
				minute = current;
				counts = new Map();
			}
			const count = (counts.get(id) ?? 0) + 1;
			counts.set(id, count);
			return count <= limit;
		},
	};
}
