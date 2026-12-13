import type { ButtonProps } from "@nextui-org/react";
import { useEffect, useState } from "react";

type OpeningPress = { x: number; y: number; at: number };

// The browser can deliver a double press to the backdrop or a filter that
// just covered the button. Suppress only the next press at the same spot.
function guardOpeningPress({ x, y, at }: OpeningPress) {
	function repeat(event: MouseEvent) {
		if (event.timeStamp - at > 300 || Math.hypot(event.clientX - x, event.clientY - y) > 8) return;
		event.preventDefault();
		event.stopPropagation();
		// Cancelling pointerdown prevents focus but the browser can still send a click.
		if (event.type === "pointerdown") window.addEventListener("click", repeat, { capture: true, once: true });
	}
	window.addEventListener("pointerdown", repeat, { capture: true, once: true });
	return () => {
		window.removeEventListener("pointerdown", repeat, true);
		window.removeEventListener("click", repeat, true);
	};
}

export function useExplore(active = true) {
	const [opener, setOpener] = useState<OpeningPress | "keyboard">();
	// A late panel download must not open the previous page's filters here.
	if (opener && !active) setOpener(undefined);
	// Catch the browser's second press before NextUI's document listener.
	useEffect(() => {
		if (opener && opener !== "keyboard") return guardOpeningPress(opener);
	}, [opener]);
	const openExplore: NonNullable<ButtonProps["onPress"]> = ({ target, pointerType, x, y }) => {
		if (pointerType === "keyboard" || pointerType === "virtual") return setOpener("keyboard");
		const { left, top } = target.getBoundingClientRect();
		setOpener({ x: left + x, y: top + y, at: performance.now() });
	};
	const exploreProps = {
		isOpen: !!opener,
		onOpenChange(open: boolean) {
			if (!open) setOpener(undefined);
		},
	};
	return { openExplore, exploreProps };
}
