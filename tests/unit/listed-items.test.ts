// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListItem } from "@/app/api/item/types";
import { listedItem, rememberListedItems } from "@/lib/listed-items";

function record(key: string, title = key) {
	return { key, title } as ListItem;
}

afterEach(() => {
	vi.restoreAllMocks();
	localStorage.clear();
});

describe("opening a record before its full details arrive", () => {
	it("keeps the latest copy of the last 100 distinct results, including a record shown again", () => {
		const first = Array.from({ length: 100 }, (_, index) => record(String(index)));
		rememberListedItems(first);
		rememberListedItems([record("0", "New title"), record("100")]);

		expect(listedItem("0")?.item?.title).toBe("New title");
		expect(listedItem("1")).toBeUndefined();
		expect(listedItem("2")?.item?.title).toBe("2");
		expect(listedItem("100")?.item?.title).toBe("100");
	});

	it("picks up another tab's list and leaves the original results unchanged", () => {
		rememberListedItems([record("a")]);
		localStorage.setItem("lastFetchedData", JSON.stringify({ items: [record("b")] }));
		const item = { ...record("c"), citation: "Already formatted" };
		rememberListedItems([item]);

		expect(listedItem("a")).toBeUndefined();
		expect(listedItem("b")?.item?.title).toBe("b");
		expect(listedItem("c")?.item?.citation).toBe("<div>Loading...</div>");
		expect(item.citation).toBe("Already formatted");
	});

	it("preserves a working preview when a related result has no record", () => {
		rememberListedItems([record("a")]);
		const response = JSON.parse('{"hits":[null,{"key":"b","title":"Related"}]}');
		rememberListedItems(response.items);
		rememberListedItems(response.hits);
		expect(listedItem("a")?.item?.title).toBe("a");
		expect(listedItem("b")?.item?.title).toBe("Related");
	});

	it("waits for the actual record if the stored list is damaged or unavailable", () => {
		localStorage.setItem("lastFetchedData", "{");
		expect(listedItem("a")).toBeUndefined();
		rememberListedItems([record("a")]);
		expect(listedItem("a")?.item?.title).toBe("a");

		vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
			throw new DOMException("Storage disabled", "SecurityError");
		});
		rememberListedItems([record("b")]);
		expect(listedItem("a")).toBeUndefined();
	});
});
