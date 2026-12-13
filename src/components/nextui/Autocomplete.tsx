"use client";

import { Autocomplete as NextUIAutocomplete, type AutocompleteProps } from "@nextui-org/react";
import { useDialogOverlay } from "./Popover";

export function Autocomplete<T extends object>(props: AutocompleteProps<T>) {
	return <NextUIAutocomplete {...props} popoverProps={{ ...props.popoverProps, ...useDialogOverlay() }} />;
}
