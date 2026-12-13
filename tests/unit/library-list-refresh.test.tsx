// @vitest-environment jsdom

import { createContext, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig, type Cache } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ total: 1, listRequests: 0 }));

vi.mock("next/navigation", () => ({ usePathname: () => "/lib" }));
vi.mock("@/context/FiltersProvider", () => ({
	useFiltersContext: () => ({ queryParams: { page: 1, search: "water" }, handlePageChange: vi.fn() }),
}));
vi.mock("@/context/Providers", () => ({
	CacheContext: createContext({ cacheItems: () => undefined, getCachedItems: () => undefined }),
	useLastFetchedData: () => ({ setLastFetchedData: () => undefined }),
}));
vi.mock("@/lib/utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/utils")>()),
	fetcher: async (key: string) => {
		if (!key.startsWith("/items")) throw new Error(`unexpected read ${key}`);
		server.listRequests += 1;
		return { items: [], totalItems: server.total, totalPages: 1, currentPage: 1 };
	},
}));

import { useItemsList } from "@/hooks/useItemsList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The library's list of results for a search. */
function LibraryList() {
	const { itemsData } = useItemsList();
	return <p>{itemsData ? `${itemsData.totalItems} results` : "loading"}</p>;
}

let container: HTMLDivElement;
let root: Root;
let cache: Cache;

function render(showList: boolean) {
	act(() => {
		root.render(<SWRConfig value={{ provider: () => cache }}>{showList ? <LibraryList /> : null}</SWRConfig>);
	});
}

const list = () => container.querySelector("p")?.textContent;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	cache = new Map() as unknown as Cache;
	Object.assign(server, { total: 1, listRequests: 0 });
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.useRealTimers();
});

describe("the library's list shown again", () => {
	it("keeps what it loaded within a minute, without reading it again", async () => {
		render(true);
		await vi.waitFor(() => expect(list()).toBe("1 results"));

		// The reader opens a record and comes back; meanwhile an editor publishes a match.
		render(false);
		server.total = 2;
		await act(async () => vi.advanceTimersByTime(30_000));
		render(true);
		await act(async () => vi.advanceTimersByTime(100));

		expect(list()).toBe("1 results");
		expect(server.listRequests).toBe(1);
	});

	it("shows what it loaded, then what was published since, once a minute has passed", async () => {
		render(true);
		await vi.waitFor(() => expect(list()).toBe("1 results"));

		render(false);
		server.total = 2;
		await act(async () => vi.advanceTimersByTime(61_000));
		render(true);

		expect(list()).toBe("1 results");
		await vi.waitFor(() => expect(list()).toBe("2 results"));
		expect(server.listRequests).toBe(2);
	});
});
