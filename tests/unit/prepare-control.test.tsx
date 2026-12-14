// @vitest-environment jsdom
import { InlineCitationCard, InlineCitationCardTrigger } from "@/components/ai-elements/InlineCitation";
import { trackMousePosition } from "@/lib/prepare-control";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next-intl", async () => ({ ...(await vi.importActual<typeof import("next-intl")>("next-intl")), ...(await (await import("../helpers/next-intl-english")).englishIntl()) }));
vi.mock("@/context/LibraryConfigProvider", () => ({
	useLibraryConfig: () => ({ citations: { enabled: true, showUrl: false } }),
}));

// This test never opens the panel or renders its formatted HTML.
vi.mock("@/components/features/items/CitationText", () => ({ CitationText: () => null }));

const { CitationControl } = await import("@/components/features/items/CitationControl");

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let stop: () => void;

beforeEach(() => {
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
	stop = trackMousePosition();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.useFakeTimers();
});

afterEach(() => {
	act(() => root.unmount());
	stop();
	host.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function point(target: Element, type: string, clientX: number) {
	target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse", clientX }));
	target.dispatchEvent(new MouseEvent(type.replace("pointer", "mouse"), { bubbles: true, clientX }));
}

it("requests citations for a deliberate hover or keyboard focus, skipping buttons that scroll or pass under the mouse", async () => {
	const reads: string[] = [];
	vi.stubGlobal("fetch", async (url: string) => {
		reads.push(url);
		return Response.json({ citations: {} });
	});
	await act(async () => root.render(
		<>
			{["SCROLL22", "PASSED22", "HOVER222", "FOCUS222"].map(key =>
				<CitationControl key={key} item={{ key, title: key, itemType: "Report" }} />,
			)}
		</>,
	));
	const [scroll, pass, hover, focus] = host.querySelectorAll("button");
	await act(async () => {
		point(host, "pointermove", 10);
		point(scroll, "pointerover", 10);
		// WebKit can send a move at the same viewport position after scrolling.
		point(scroll, "pointermove", 10);
		await vi.advanceTimersByTimeAsync(500);
		point(scroll, "pointerout", 10);
		point(pass, "pointerover", 30);
		// At about 500 px/s, crossing even a button can take over 100 ms.
		for (let x = 30; x < 110; x += 8) {
			point(pass, "pointermove", x);
			await vi.advanceTimersByTimeAsync(16);
		}
		point(pass, "pointerout", 110);
		point(hover, "pointerover", 55);
		point(hover, "pointermove", 55);
		await vi.advanceTimersByTimeAsync(500);
	});
	expect(reads).toEqual(["/api/item/HOVER222/citation"]);
	act(() => focus.focus());
	expect(reads.at(-1)).toBe("/api/item/FOCUS222/citation");
});

it("keeps the reference preview closed after scrolling or tapping until the mouse really moves", async () => {
	const open = vi.fn();
	await act(async () => root.render(
		<InlineCitationCard onOpenChange={open}>
			<InlineCitationCardTrigger><a href="#reference">Book</a></InlineCitationCardTrigger>
		</InlineCitationCard>,
	));
	const link = host.querySelector("a")!;
	await act(async () => {
		point(host, "pointermove", 14);
		point(link, "pointerover", 14);
		point(link, "pointermove", 14);
		await vi.advanceTimersByTimeAsync(500);
		// After a tap WebKit sends a mousemove at the released finger's position.
		link.dispatchEvent(new PointerEvent("pointerup", { clientX: 20, pointerType: "touch", bubbles: true }));
		link.dispatchEvent(new MouseEvent("mousemove", { clientX: 20, bubbles: true }));
		await vi.advanceTimersByTimeAsync(500);
	});
	expect(open).not.toHaveBeenCalled();
	await act(async () => {
		point(link, "pointermove", 28);
		await vi.advanceTimersByTimeAsync(500);
	});
	expect(open).toHaveBeenCalledWith(true);
});
