import { expect, it } from "vitest";

import { clientIp, withVisitorAddress } from "@/lib/client-ip";

it("takes the address Cloudflare reports only from Cloudflare", () => {
	const ip = (headers: Record<string, string>) => clientIp(new Headers(headers));
	expect(ip({ "x-real-ip": "172.70.1.2", "cf-connecting-ip": "203.0.113.9" })).toBe("203.0.113.9");
	expect(ip({ "x-real-ip": "2606:4700::1", "cf-connecting-ip": "2001:db8::9" })).toBe("2001:db8::9");
	expect(ip({ "x-real-ip": "198.51.100.4", "cf-connecting-ip": "66.249.66.1" })).toBe("198.51.100.4");
	expect(ip({})).toBeNull();
});

it("takes the address Vercel reports only on the route of a library another host's Vercel project forwards", () => {
	const sent = { "x-real-ip": "172.70.1.2", "cf-connecting-ip": "54.255.1.2", "x-vercel-forwarded-for": "203.0.113.9" };
	expect(clientIp(new Headers({ ...sent, host: "library-origin.test", "x-forwarded-host": "library.test" }))).toBe("203.0.113.9");
	expect(clientIp(new Headers({ ...sent, host: "library.test", "x-forwarded-host": "library.test" }))).toBe("54.255.1.2");
});

it("gives Better Auth the visitor's address in place of one the visitor sent", () => {
	expect(withVisitorAddress(new Headers({ "x-real-ip": "198.51.100.4", "x-visitor-address": "203.0.113.9" })).get("x-visitor-address")).toBe("198.51.100.4");
	expect(withVisitorAddress(new Headers({ "x-visitor-address": "203.0.113.9" })).has("x-visitor-address")).toBe(false);
});
