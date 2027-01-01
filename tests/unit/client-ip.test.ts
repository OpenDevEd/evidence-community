import { expect, it } from "vitest";

import { clientIp } from "@/lib/client-ip";

it("takes the address Cloudflare reports only from Cloudflare", () => {
	const ip = (headers: Record<string, string>) => clientIp(new Headers(headers));
	expect(ip({ "x-real-ip": "172.70.1.2", "cf-connecting-ip": "203.0.113.9" })).toBe("203.0.113.9");
	expect(ip({ "x-real-ip": "2606:4700::1", "cf-connecting-ip": "2001:db8::9" })).toBe("2001:db8::9");
	expect(ip({ "x-real-ip": "198.51.100.4", "cf-connecting-ip": "66.249.66.1" })).toBe("198.51.100.4");
	expect(ip({})).toBeNull();
});
