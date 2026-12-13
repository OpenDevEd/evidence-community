// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
	useTranslations: () => (key: string) => key,
}));
vi.mock("@/i18n/routing", () => ({ usePathname: () => "/lib" }));

import { SearchBar } from "@/components/features/SearchBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

const field = () => container.querySelector("input")!;

async function type(value: string) {
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field(), value);
		field().dispatchEvent(new Event("input", { bubbles: true }));
	});
}

async function pressEnter() {
	await act(async () => {
		field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	});
}

function render(handleSearchChange: (search: string) => void, onSearchAgain: () => void) {
	act(() => {
		root.render(<SearchBar handleSearchChange={handleSearchChange} onSearchAgain={onSearchAgain} search="water" />);
	});
}

describe("Enter in the search field", () => {
	it("runs the search already shown again, so what was published since it ran shows", async () => {
		const handleSearchChange = vi.fn();
		const onSearchAgain = vi.fn();
		render(handleSearchChange, onSearchAgain);

		await pressEnter();

		expect(onSearchAgain).toHaveBeenCalledTimes(1);
		expect(handleSearchChange).not.toHaveBeenCalled();
	});

	it("runs what was typed, once, without running the old search again", async () => {
		const handleSearchChange = vi.fn();
		const onSearchAgain = vi.fn();
		render(handleSearchChange, onSearchAgain);

		await type("water sanitation");
		await pressEnter();

		expect(handleSearchChange).toHaveBeenCalledTimes(1);
		expect(handleSearchChange).toHaveBeenCalledWith("water sanitation");
		expect(onSearchAgain).not.toHaveBeenCalled();
	});
});
