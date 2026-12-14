import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET as facets } from "@/app/api/facets/route";
import { GET as topicTree } from "@/app/api/topics/tree/route";
import { filterJson, parseFilterJson, publicFilterResponse } from "@/lib/public-filter-response";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { cloneLibraryConfig, maximalLibraryConfig } from "../fixtures/library-config";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/config/library-config/server", () => ({ getLibraryConfig: async () => config }));
vi.mock("@/db", () => ({ getDatabase: async () => ({}) }));
vi.mock("@/lib/search", () => ({
	getPublicFacetsJson: async () => filterJson(counts()),
	getPublicTopicTreeJson: async () => filterJson(tree),
}));

const config = libraryConfigSchema.parse(cloneLibraryConfig(maximalLibraryConfig));
const tree = { nodes: ["Chemistry"] };
const answer = (total: number) => ({ facetDistribution: { institution: { "Université": total } }, totals: { "*": total } });
const counts = vi.fn(() => answer(2_000));
const request = (encoding: string, match?: string, query = "") => new NextRequest(`https://example.org/api/facets${query}`, {
	headers: { "accept-encoding": encoding, ...(match ? { "if-none-match": match } : {}) },
});
const topics = (tag?: string) => topicTree(new NextRequest("https://example.org/api/topics/tree", {
	headers: { "accept-encoding": "br", ...(tag ? { "if-none-match": tag } : {}) },
}));

beforeEach(() => {
	config.topics.enabled = true;
});

it("keeps the same cached answer readable after another reader cancels", async () => {
	const data = { nodes: ["العلوم", "Éducation", "学習"] };
	const cached = filterJson(data);
	const read = () => publicFilterResponse(request("identity"), cached, "public");
	const first = read();
	const second = read();
	await first.body!.cancel();
	expect(await second.text()).toBe(JSON.stringify(data));
	expect(await read().json()).toEqual(data);
	expect(parseFilterJson(cached.json)).toEqual(data);
});

it("returns the current counts when the reader has an older copy", async () => {
	const result = await facets(request("gzip", '"other"'));
	expect(result.status).toBe(200);
	expect(result.headers.get("vary")).toContain("Accept-Encoding");
	expect(result.headers.get("content-type")).toBe("application/json");
	expect(await result.json()).toEqual(counts());
});

it("revalidates across encodings and stops matching as soon as a count changes", async () => {
	const first = await facets(request("gzip"));
	const tag = first.headers.get("etag")!;
	expect(tag).toMatch(/^W\/"[^"]+"$/);
	const same = await facets(request("br", `"other", ${tag.slice(2)}`));
	expect(same.status).toBe(304);
	expect(same.body).toBeNull();
	for (const name of ["etag", "vary", "cache-control"]) expect(same.headers.get(name)).toBe(first.headers.get(name));

	const updated = answer(2_001);
	counts.mockReturnValueOnce(updated);
	const changed = await facets(request("gzip", tag));
	expect(changed.status).toBe(200);
	expect(changed.headers.get("etag")).not.toBe(tag);
	expect(await changed.json()).toEqual(updated);
});

it("reuses topic trees only while topics are enabled and the query is valid", async () => {
	const result = await topics();
	expect(result.headers.get("cache-control")).toBe("public, max-age=300, stale-while-revalidate=86400");
	expect(await result.json()).toEqual(tree);
	const tag = result.headers.get("etag")!;
	expect((await topics(tag)).status).toBe(304);
	config.topics.enabled = false;
	const disabled = await topics(tag);
	expect(disabled.status).toBe(404);
	expect(disabled.headers.get("cache-control")).toBe("no-store");
	const invalid = await facets(request("br", "*", "?search=a&search=b"));
	expect(invalid.status).toBe(400);
	expect(invalid.headers.get("cache-control")).toBe("no-store");
});
