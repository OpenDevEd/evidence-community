// Asks Cloudflare whether a Turnstile answer is genuine (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type Verdict = { success: boolean; errors: string[] };

export async function verifyTurnstile(secret: string, token: string, remoteIp: string | null, fetcher: typeof fetch = fetch): Promise<Verdict> {
	const body = new URLSearchParams({ secret, response: token });
	if (remoteIp) body.set("remoteip", remoteIp);
	try {
		const response = await fetcher(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(5_000) });
		const result = (await response.json()) as { success?: unknown; "error-codes"?: unknown };
		return { success: result.success === true, errors: Array.isArray(result["error-codes"]) ? result["error-codes"].map(String) : [] };
	} catch (error) {
		return { success: false, errors: [`siteverify-unreachable: ${String(error).slice(0, 120)}`] };
	}
}
