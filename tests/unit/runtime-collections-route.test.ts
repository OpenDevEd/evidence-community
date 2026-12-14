import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCachedCollections, getRecordCollections } from "@/app/api/cache";
import { getCollections } from "@/app/api/collections/data";
import type { Item } from "@/app/api/item/types";
import { GET } from "@/app/api/collections/route";
import { RuntimeCollectionConfigurationError } from "@/lib/collections";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/config/library-config/server", () => ({ getLibraryConfig: async () => config }));
vi.mock("@/app/api/collections/data", () => ({ getCollections: vi.fn() }));

const config = { collections: [{ id: "ONECHILD", enabled: true }] };
const read = (etag?: string) => GET(new Request("https://example.org/api/collections", {
	headers: etag ? { "if-none-match": etag } : {},
}));

beforeEach(() => {
	config.collections = [{ id: "ONECHILD", enabled: true }];
	vi.mocked(getCollections).mockReset();
});

describe("runtime collections route", () => {
	const time = new Date("2026-07-28T00:00:00.123Z");
	const row = {
		key: "ONECHILD", sourceConnectionKey: "native", sourceRecordKey: "ONECHILD",
		revision: 1, name: "History", sortOrder: 1024, deleted: 0, parentCollection: null,
		numItems: 1, numCollections: 0, createdAt: time, updatedAt: time, deletedAt: null,
		relations: { createdAt: time.toISOString() },
	};

	it("answers both readers without loading any rows when there are no sections", async () => {
		config.collections = [];
		expect(await getCachedCollections()).toEqual([]);
		const withCollections = await getRecordCollections();
		expect(withCollections({ collectionsAncestry: ["ONECHILD"] })).toHaveProperty("collectionsData", []);
		const response = await read();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ collections: [] });
		expect(getCollections).not.toHaveBeenCalled();
	});

	it("keeps server dates and reuses the public response only while every field matches", async () => {
		vi.mocked(getCollections).mockResolvedValue([row]);
		const response = await read();
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(JSON.stringify({ collections: [row] }));
		expect(await getCachedCollections()).toStrictEqual([row]);
		const tag = response.headers.get("etag");
		expect(tag).toBeTruthy();
		const same = await read(tag!);
		expect(same.status).toBe(304);
		expect(await same.text()).toBe("");
		expect(same.headers.get("cache-control")).toBe(response.headers.get("cache-control"));

		const changed = { ...row, name: "Science", deletedAt: time };
		vi.mocked(getCollections).mockResolvedValue([changed]);
		const fresh = await read(tag!);
		expect(fresh.status).toBe(200);
		expect(await fresh.text()).toBe(JSON.stringify({ collections: [changed] }));
		expect(await getCachedCollections()).toStrictEqual([changed]);
	});

	it("joins records in ancestry order and keeps each response independent across catalog edits", async () => {
		const other = { ...row, key: "OTHER222", name: "Science", deletedAt: time };
		vi.mocked(getCollections).mockResolvedValue([row, other]);
		const readRecords = await getRecordCollections();
		const record: Pick<Item, "collectionsAncestry" | "collectionsData"> = {
			collectionsAncestry: ["OTHER222", "MISSING1", "ONECHILD", "OTHER222"],
		};
		readRecords(record);
		expect(record.collectionsData).toStrictEqual([other, row, other]);
		const copy = record.collectionsData![0];
		copy.name = "Local edit";
		copy.createdAt.setTime(0);
		Object.assign(copy.relations!, { createdAt: "local" });

		const same = await getRecordCollections();
		expect(same({ collectionsAncestry: ["OTHER222"] })).toHaveProperty("collectionsData", [other]);
		const renamed = { ...row, name: "New name" };
		vi.mocked(getCollections).mockResolvedValue([renamed]);
		const edited = await getRecordCollections();
		expect(edited({ collectionsAncestry: record.collectionsAncestry })).toHaveProperty("collectionsData", [renamed]);
		expect(readRecords({ collectionsAncestry: ["ONECHILD"] })).toHaveProperty("collectionsData", [row]);
		expect(edited({})).toHaveProperty("collectionsData", undefined);
	});

	it("checks disabled sections too and never reuses the old response for a missing ID", async () => {
		config.collections = [{ id: "MISSING1", enabled: false }];
		vi.mocked(getCollections).mockRejectedValue(new RuntimeCollectionConfigurationError(["MISSING1"]));
		const response = await read("*");
		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({
			error: "INVALID_LIBRARY_COLLECTIONS",
			missingIds: ["MISSING1"],
		});
		await expect(getCachedCollections()).rejects.toThrow(RuntimeCollectionConfigurationError);
		await expect(getRecordCollections()).rejects.toThrow(RuntimeCollectionConfigurationError);
	});
});
