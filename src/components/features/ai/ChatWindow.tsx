"use client";

import { type ComponentProps, useCallback, useState } from "react";
import useSWRImmutable from "swr/immutable";
import type ChatModal from "../modals/ChatModal";
import { prepareChatText } from "./ChatMarkdown";

// A publication and a reader's list have different conversation scopes. Each window
// mounts on first use and stays mounted while closed to keep its own conversation.
export function ChatWindow(props: ComponentProps<typeof ChatModal>) {
	const { data: Window } = useSWRImmutable("library-chat-window", () =>
		import("../modals/ChatModal").then(module => module.default),
	);
	return Window ? <Window {...props} /> : null;
}

export function useChatWindowVisibility() {
	const [opened, setOpened] = useState(false);
	const [isOpen, setIsOpen] = useState(false);
	const open = useCallback(() => {
		prepareChatText();
		setOpened(true);
		setIsOpen(true);
	}, []);
	return { open, opened, isOpen, onOpenChange: setIsOpen };
}
