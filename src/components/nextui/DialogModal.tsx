import { Modal, type ModalProps } from "@nextui-org/react";
import { DialogLayer } from "./Popover";
import { twMerge } from "@/lib/tw-merge";

export default function DialogModal({
	classNames,
	size = "md",
	...props
}: ModalProps) {
	return (
		<Modal
			backdrop="opaque"
			classNames={{
				...classNames,
				// The screen is a container, by both sides, for the rules a phone at large text needs (globals.css, modal-screen).
				wrapper: twMerge("[container-name:modal-screen] [container-type:size]", classNames?.wrapper),
				base: twMerge(
					"border border-black/10 bg-background_light dark:border-white/10 dark:bg-card",
					size === "full" ? "" : "w-dialog sm:w-full",
					// On a phone a dialog hangs from the foot of the screen: one taller than the screen (large text) ran off its top,
					// title and close button out of reach (Save to collection at y -158 at 390px and 200%). It stops at the screen's
					// height and scrolls instead. A dialog that fits is as before.
					size !== "full" && (props.scrollBehavior ?? "normal") === "normal" && "max-sm:max-h-[calc(100%-0.5rem)] max-sm:overflow-y-auto",
					classNames?.base,
				),
			}}
			hideCloseButton
			size={size}
			{...props}
		>
			<DialogLayer>{props.children}</DialogLayer>
		</Modal>
	);
}
