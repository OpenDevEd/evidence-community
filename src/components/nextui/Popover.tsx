"use client";

import type { ComponentProps } from "react";
import { Popover as NextUIPopover } from "@nextui-org/react";

export { PopoverContent, PopoverTrigger } from "@nextui-org/react";

/**
 * An open dialog hides from screen readers everything added to the page outside it, and NextUI never takes that back
 * from a popover or menu opened inside the dialog, so its choices were unreadable. A top layer, as React Aria marks its
 * own, is left visible.
 */
export const TOP_LAYER = { "data-react-aria-top-layer": "true" } as const;

export function Popover(props: ComponentProps<typeof NextUIPopover>) {
	return <NextUIPopover {...TOP_LAYER} {...props} />;
}
