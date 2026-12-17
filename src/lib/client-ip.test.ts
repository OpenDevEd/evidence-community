import assert from "node:assert/strict";
import test from "node:test";
import { clientIp } from "./client-ip";

const headers = (values: Record<string, string>) => (name: string) => values[name] ?? null;

test("behind Cloudflare the visitor is the address Cloudflare reports", () => {
	assert.equal(clientIp(headers({ "x-real-ip": "172.70.1.2", "cf-connecting-ip": "203.0.113.9" })), "203.0.113.9");
	assert.equal(clientIp(headers({ "x-real-ip": "2606:4700::1", "cf-connecting-ip": "2001:db8::9" })), "2001:db8::9");
});

test("on a domain that doesn't go through Cloudflare, a Cloudflare header from the visitor is ignored", () => {
	assert.equal(clientIp(headers({ "x-real-ip": "198.51.100.4", "cf-connecting-ip": "66.249.66.1" })), "198.51.100.4");
});

test("no address at all is null", () => {
	assert.equal(clientIp(headers({})), null);
});
