import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// next-intl's middleware entry needs the Next runtime; these checks stop before locale formatting.
vi.mock("next-intl/middleware", () => ({
	default: () => () => NextResponse.next(),
}));

const mocks = vi.hoisted(() => ({
	loadLibraryConfig: vi.fn(),
	readItemRedirect: vi.fn(),
}));

vi.mock("@/config/library-config/source", () => ({ loadLibraryConfig: mocks.loadLibraryConfig }));
vi.mock("@/lib/item-redirects", () => ({ readItemRedirect: mocks.readItemRedirect }));

import proxy from "@/proxy";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { minimalLibraryConfig } from "../fixtures/library-config";

beforeEach(() => {
	const config = libraryConfigSchema.parse(structuredClone(minimalLibraryConfig));
	config.generation.redirects = true;
	mocks.loadLibraryConfig.mockResolvedValue(config);
	mocks.readItemRedirect.mockReset();
});

it("sends an old record key to the record's current key, keeping the rest of the path", async () => {
	mocks.readItemRedirect.mockResolvedValue("NEWKEY01");
	const response = await proxy(new NextRequest("http://localhost/lib/OLDKEY01/export/ris"));
	expect(response.status).toBe(301);
	expect(new URL(response.headers.get("location")!).pathname).toBe("/lib/NEWKEY01/export/ris");
	expect(mocks.readItemRedirect).toHaveBeenCalledWith(expect.anything(), "OLDKEY01");
});

it("looks up a record once across the public request and its internal locale rewrite", async () => {
	mocks.readItemRedirect.mockResolvedValue(null);
	await proxy(new NextRequest("http://localhost/lib/CURRENT1"));
	await proxy(new NextRequest("http://localhost/en-GB/lib/CURRENT1", {
		headers: { "x-next-intl-locale": "en-GB" },
	}));
	expect(mocks.readItemRedirect).toHaveBeenCalledExactlyOnceWith(expect.anything(), "CURRENT1");
});

it.each([
	{ prefix: "/en-GB", headers: undefined },
	{ prefix: "", headers: { "x-next-intl-locale": "en-GB" } },
])("checks a direct $prefix/lib link and keeps the query when a record moved", async ({ prefix, headers }) => {
	mocks.readItemRedirect.mockResolvedValue("NEWKEY01");
	const response = await proxy(new NextRequest(`http://localhost${prefix}/lib/OLDKEY01?from=profile`, { headers }));
	expect(response.status).toBe(301);
	expect(response.headers.get("location")).toBe("http://localhost/lib/NEWKEY01?from=profile");
});

it("shows the record under the key asked for when the lookup finds nothing or fails", async () => {
	mocks.readItemRedirect.mockResolvedValueOnce(null);
	expect((await proxy(new NextRequest("http://localhost/lib/OLDKEY01"))).status).not.toBe(301);
	mocks.readItemRedirect.mockRejectedValueOnce(new Error("Redirect lookup timeout"));
	expect((await proxy(new NextRequest("http://localhost/lib/OLDKEY01"))).status).not.toBe(301);
});

it.each([
	{ from: "/lib/W4317716365", to: "/lib/NEWKEY01" },
	{ from: "/fr/lib/5370/export/ris", to: "/lib/NEWKEY01/export/ris" },
	// A file's id on the earlier site names nothing here, so its link opens the record.
	{ from: "/lib/5370/download/5370-pdf", to: "/lib/NEWKEY01" },
])("sends $from, a link to an earlier site at this address, to the record's current key", async ({ from, to }) => {
	mocks.readItemRedirect.mockResolvedValue("NEWKEY01");
	const response = await proxy(new NextRequest(`http://localhost${from}`));
	expect(response.status).toBe(301);
	expect(new URL(response.headers.get("location")!).pathname).toBe(to);
});

it("looks nothing up for a path under /lib that no site used as a record key", async () => {
	mocks.readItemRedirect.mockResolvedValue("NEWKEY01");
	expect((await proxy(new NextRequest("http://localhost/lib/not-a-key"))).status).not.toBe(301);
	expect(mocks.readItemRedirect).not.toHaveBeenCalled();
});

it("leaves an earlier site's key alone when no record took its place or redirects are off", async () => {
	mocks.readItemRedirect.mockResolvedValueOnce(null);
	expect((await proxy(new NextRequest("http://localhost/lib/W4317716365"))).status).not.toBe(301);

	const config = libraryConfigSchema.parse(structuredClone(minimalLibraryConfig));
	config.generation.redirects = false;
	mocks.loadLibraryConfig.mockResolvedValue(config);
	mocks.readItemRedirect.mockClear();
	expect((await proxy(new NextRequest("http://localhost/lib/W4317716365"))).status).not.toBe(301);
	expect(mocks.readItemRedirect).not.toHaveBeenCalled();
});

it("looks a configured redirect up over plain HTTP from this server, which reads as https://localhost:3000 behind the community's proxy", async () => {
	const fetchMock = vi.fn(async () => Response.json({ destination: "/lib/NEWKEY01" }));
	vi.stubGlobal("fetch", fetchMock);
	try {
		const response = await proxy(new NextRequest("https://localhost:3000/old-report"));
		expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("http://localhost:3000/api/redirects/old-report");
		expect(new URL(response.headers.get("location")!, "https://localhost:3000").pathname).toBe("/lib/NEWKEY01");
	} finally {
		vi.unstubAllGlobals();
	}
});
