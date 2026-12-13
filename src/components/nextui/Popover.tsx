"use client";

import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { Popover as NextUIPopover } from "@nextui-org/react";

export { PopoverContent, PopoverTrigger } from "@nextui-org/react";

const InDialog = createContext(false);

/** What a dialog or sheet draws, so the popovers and menus opened from it stay readable (`useTopLayer`). */
export function DialogLayer({ children }: { children: ReactNode }) {
	return <InDialog.Provider value={true}>{children}</InDialog.Provider>;
}

const TOP_LAYER = { "data-react-aria-top-layer": "true" } as const;

/**
 * An open dialog hides from screen readers everything added to the page outside it, and NextUI never takes that back
 * from a popover or menu opened inside the dialog, so its choices were unreadable. A top layer, as React Aria marks its
 * own, is left visible. Only inside a dialog: React Aria counts no click inside a top layer as one outside, so a list
 * opened from a popover elsewhere stayed open when the rest of the popover was clicked.
 */
export function useTopLayer() {
	return useContext(InDialog) ? TOP_LAYER : undefined;
}

export function Popover(props: ComponentProps<typeof NextUIPopover>) {
	return <NextUIPopover {...useTopLayer()} {...props} />;
}
