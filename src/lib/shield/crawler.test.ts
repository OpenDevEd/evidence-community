import assert from "node:assert/strict";
import test from "node:test";
import { claimedCrawler, verifyCrawler, type Resolver } from "./crawler";

const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

function resolver(ptr: Record<string, string[]>, a: Record<string, string[]>): Resolver {
	return {
		reverse: async (ip) => ptr[ip] ?? Promise.reject(new Error("ENOTFOUND")),
		resolve: async (name) => a[name] ?? Promise.reject(new Error("ENOTFOUND")),
	};
}

test("search crawlers are recognised by their user agent, ordinary browsers aren't", () => {
	assert.deepEqual(claimedCrawler(GOOGLEBOT), ["googlebot.com", "google.com"]);
	assert.deepEqual(claimedCrawler("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"), ["search.msn.com"]);
	assert.equal(claimedCrawler("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"), null);
	assert.equal(claimedCrawler(null), null);
});

test("a crawler whose address resolves to the operator's domain and back is verified", async () => {
	const dns = resolver({ "66.249.66.1": ["crawl-66-249-66-1.googlebot.com"] }, { "crawl-66-249-66-1.googlebot.com": ["66.249.66.1"] });
	assert.equal(await verifyCrawler("66.249.66.1", ["googlebot.com", "google.com"], dns), true);
});

test("a name that only contains the operator's domain is not enough", async () => {
	const dns = resolver({ "198.51.100.7": ["crawl.googlebot.com.example.net"] }, { "crawl.googlebot.com.example.net": ["198.51.100.7"] });
	assert.equal(await verifyCrawler("198.51.100.7", ["googlebot.com"], dns), false);
});

test("the operator's name must resolve back to the same address", async () => {
	const dns = resolver({ "198.51.100.8": ["crawl-1.googlebot.com"] }, { "crawl-1.googlebot.com": ["66.249.66.1"] });
	assert.equal(await verifyCrawler("198.51.100.8", ["googlebot.com"], dns), false);
});

test("an address without reverse DNS is not a verified crawler", async () => {
	assert.equal(await verifyCrawler("198.51.100.9", ["googlebot.com"], resolver({}, {})), false);
});
