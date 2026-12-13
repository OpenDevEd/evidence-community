"use client";

import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { Popover as NextUIPopover } from "@nextui-org/react";

export { PopoverContent, PopoverTrigger } from "@nextui-org/react";

const InDialog = createContext(false);

/** What a dialog or sheet draws, so the popovers and menus opened from it stay readable (`useDialogOverlay`). */
export function DialogLayer({ children }: { children: ReactNode }) {
	return <InDialog.Provider value={true}>{children}</InDialog.Provider>;
}

const DIALOG_OVERLAY = { "data-dialog-overlay": "true" } as const;

/**
 * The dialog hides new portals from screen readers. Our ariaHideOutside patch exempts its own menus
 * and popovers. React Aria's top-layer marker would also ignore clicks back into the parent popover,
 * leaving a nested list open over it.
 */
export function useDialogOverlay() {
	return useContext(InDialog) ? DIALOG_OVERLAY : undefined;
}

export function Popover(props: ComponentProps<typeof NextUIPopover>) {
	return <NextUIPopover {...useDialogOverlay()} {...props} />;
}
