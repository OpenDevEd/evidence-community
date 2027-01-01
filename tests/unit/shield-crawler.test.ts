import { describe, expect, it } from "vitest";

import { claimedCrawler, verifyCrawler } from "@/lib/shield/crawler";

const GOOGLE = ["googlebot.com", "google.com"];
const verify = (ip: string, names: string[], addresses: string[]) => verifyCrawler(ip, GOOGLE, { reverse: async () => names, resolve: async () => addresses });

describe("search crawlers the gate lets through", () => {
	it("are recognised by user agent, and ordinary browsers aren't", () => {
		expect(claimedCrawler("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")).toEqual(GOOGLE);
		expect(claimedCrawler("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36")).toBeNull();
		expect(claimedCrawler(null)).toBeNull();
	});

	it("have an address that resolves to the operator's domain and back", async () => {
		expect(await verify("66.249.66.1", ["crawl-66-249-66-1.googlebot.com"], ["66.249.66.1"])).toBe(true);
		expect(await verify("198.51.100.7", ["crawl.googlebot.com.example.net"], ["198.51.100.7"])).toBe(false);
		expect(await verify("198.51.100.8", ["crawl-1.googlebot.com"], ["66.249.66.1"])).toBe(false);
		expect(await verify("198.51.100.9", [], [])).toBe(false);
	});
});
