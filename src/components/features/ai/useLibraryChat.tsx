"use client";

import type { ComponentProps } from "react";
import useSWRImmutable from "swr/immutable";
import type { LibrarySearchContext } from "@/lib/search-context";
import type { ChatWindowHandle } from "../modals/ChatModal";
import type { EngagedLibraryPanel } from "../resources/EngagedLibraryPanel";
import { useSearchChat } from "./AskAboutHere";
import { ChatWindow, useChatWindowVisibility } from "./ChatWindow";
import { usePendingAction } from "./usePendingAction";

type Panel = Omit<ComponentProps<typeof EngagedLibraryPanel>, "modelId">;

export function useLibraryChat(searchContext: LibrarySearchContext, panel: Panel, headless?: boolean) {
	const { modelId, setSelectedModelId, inline, engaged } = useSearchChat(!!searchContext.readerList, headless);
	const { data, error, mutate } = useSWRImmutable(inline ? "library-inline-chat" : null, () =>
		import("./LibrarySearchChat").then(module => module.libraryChat),
	);
	const { open, opened, isOpen, onOpenChange } = useChatWindowVisibility();
	// Don't send or clear a waiting question if the reader has moved to different results.
	const { connect, dispatch } = usePendingAction<ChatWindowHandle>(JSON.stringify([modelId, inline, searchContext]));
	const ask = (text: string, clear: () => void) => dispatch(chat => {
		if (chat.ask(text)) clear();
	});
	if (!modelId) return;
	if (inline) {
		return {
			engaged,
			ask: (text: string, clear: () => void) => {
				if (error) void mutate();
				ask(text, clear);
			},
			listener: data && <data.LibraryQuestions ref={connect} searchContext={searchContext} />,
			column: data && <data.InlineLibraryChat key={modelId} modelId={modelId} searchContext={searchContext} />,
			panel: data && <data.EngagedLibraryPanel key={modelId} modelId={modelId} {...panel} />,
		};
	}

	// Keep reader-list questions scoped to that list. The publication window persists across pages.
	return {
		engaged: false,
		ask: (text: string, clear: () => void) => {
			open();
			if (text.trim()) ask(text, clear);
		},
		listener: opened && (
			<ChatWindow
				key={modelId}
				ref={connect}
				isOpen={isOpen}
				onOpenChange={onOpenChange}
				modelId={modelId}
				onModelChange={setSelectedModelId}
				searchContext={searchContext}
			/>
		),
	};
}
