import { Modal, ModalProps } from "@nextui-org/react";
import { DialogLayer } from "./Popover";

export default function FullScreenModal(props: ModalProps) {
	return (
		<Modal
			backdrop="opaque"
			size="5xl"
			scrollBehavior="inside"
			placement="top-center"
			hideCloseButton
			classNames={{
				backdrop:
					"max-sm:bg-background_light-400 max-sm:dark:bg-background-400",
				base: "bg-background_light dark:bg-card sm:border border-black/10 dark:border-white/10 mx-0 my-0 rounded-none outline-none sm:rounded-large min-h-dvh lg:min-h-0",
			}}
			{...props}
		>
			<DialogLayer>{props.children}</DialogLayer>
		</Modal>
	);
}
