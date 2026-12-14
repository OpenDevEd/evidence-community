import type { MouseEvent, PointerEvent, SyntheticEvent } from "react";

// WebKit can send mousemove when scrolling under a still pointer or just
// after a tap, at the same viewport position as the preceding pointerup.
const stationary = new WeakSet<Event>();

export function trackMousePosition() {
	let x: number | undefined;
	let y: number | undefined;
	function move(event: globalThis.MouseEvent) {
		if (x === undefined || (x === event.clientX && y === event.clientY)) stationary.add(event);
		x = event.clientX;
		y = event.clientY;
	}
	function reset() {
		x = y = undefined;
	}
	document.addEventListener("mousemove", move, { capture: true, passive: true });
	document.addEventListener("pointerup", move, { capture: true, passive: true });
	document.addEventListener("mouseleave", reset);
	return () => {
		document.removeEventListener("mousemove", move, true);
		document.removeEventListener("pointerup", move, true);
		document.removeEventListener("mouseleave", reset);
	};
}

// The same element can re-render under the pointer. A null entry marks a
// completed hover, so a little hand movement doesn't keep starting reads.
type Pause = { x: number; y: number; frame: number };
const pointed = new WeakMap<Element, Pause | null>();

function leave({ currentTarget }: SyntheticEvent) {
	const pause = pointed.get(currentTarget);
	if (pause) window.cancelAnimationFrame(pause.frame);
	pointed.delete(currentTarget);
}

// A busy map can go over 100 ms between pointer events while drawing one
// frame. Give the browser two more frames to deliver movement before reading.
function waitForPause(target: Element, x: number, y: number, delay: number, prepare: () => void) {
	const pause = { x, y, frame: 0 };
	const ready = performance.now() + delay;
	let frames = 0;
	function check() {
		if (!target.isConnected) return;
		if (++frames < 3 || performance.now() < ready) {
			pause.frame = window.requestAnimationFrame(check);
			return;
		}
		pointed.set(target, null);
		prepare();
	}
	pause.frame = window.requestAnimationFrame(check);
	pointed.set(target, pause);
}

/** NextUI forwards mousemove and pointer presses, but filters out pointermove. */
export function onMousePause(prepare: () => void, delay: number) {
	return {
		onMouseMove({ currentTarget, nativeEvent, clientX: x, clientY: y }: MouseEvent) {
			if (stationary.has(nativeEvent)) return;
			const pause = pointed.get(currentTarget);
			if (pause === null) return;
			if (pause) {
				// Measure from the start of the pause so even a slow crossing keeps moving.
				if (Math.hypot(x - pause.x, y - pause.y) <= 4) return;
				window.cancelAnimationFrame(pause.frame);
			}
			waitForPause(currentTarget, x, y, delay, prepare);
		},
		onMouseLeave: leave,
	};
}

/** A list can scroll straight under the mouse. Wait for a brief pause,
 * but start immediately for the current record on press or focus. */
export function prepareControl(prepare: () => void) {
	function start(event: SyntheticEvent) {
		leave(event);
		pointed.set(event.currentTarget, null);
		prepare();
	}
	return {
		...onMousePause(prepare, 28),
		onPointerDown(event: PointerEvent) {
			if (event.button === 0) start(event);
		},
		onFocus: start,
		onBlur: leave,
	};
}
