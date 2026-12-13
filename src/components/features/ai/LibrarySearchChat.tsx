"use client";

import { useImperativeHandle, type Ref } from "react";
import type { LibrarySearchContext } from "@/lib/search-context";
import type { ChatWindowHandle } from "../modals/ChatModal";
import { useAskInlineChat } from "./useAskInlineChat";
import { useHandedOverQuestion } from "./useHandedOverQuestion";

import { EngagedLibraryPanel } from "../resources/EngagedLibraryPanel";
import InlineLibraryChat from "./InlineLibraryChat";

/** Listen even when the column is folded. No part of the results waits for this module. */
function LibraryQuestions({ searchContext, ref }: {
	searchContext: LibrarySearchContext;
	ref: Ref<ChatWindowHandle>;
}) {
	const ask = useAskInlineChat(searchContext);
	useImperativeHandle(ref, () => ({ ask }), [ask]);
	useHandedOverQuestion(ask);
	return null;
}

export const libraryChat = { LibraryQuestions, InlineLibraryChat, EngagedLibraryPanel };
