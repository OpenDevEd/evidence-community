"use client";

import { useCallback, type ReactNode } from "react";

import { useInlineChatDraftActions, useInlineChatLayout } from "@/context/InlineChatLayout";
import { useLibraryFeature } from "@/context/LibraryConfigProvider";
import { useSelectedModel } from "@/hooks/useSelectedModel";
import { usePathname } from "@/i18n/routing";
import { isLibraryListPath } from "@/lib/path";
import { AskAboutProvider, useAskAbout, type AttachedItem } from "./AskAbout";

/** Reader lists use a window. Only library results have a chat beside them. */
export function useSearchChat(ownList: boolean, headless?: boolean) {
	const { selectedModelId, setSelectedModelId } = useSelectedModel();
	const onLibraryPage = isLibraryListPath(usePathname());
	const canAsk = useLibraryFeature("aiSearch") && !headless && (ownList || onLibraryPage);
	const modelId = canAsk ? selectedModelId : null;
	const { engaged, setEngaged } = useInlineChatLayout();
	const inline = Boolean(modelId && !ownList);
	return { modelId, setSelectedModelId, inline, engaged: inline && engaged, setEngaged };
}

/**
 * On the library page a publication goes to the chat beside the results,
 * joining its conversation and opening it if it is closed. A reader's own list
 * has no chat beside it, nor does any other page that lists records, so there
 * the page's own choice stands.
 */
export function AskAboutHere({ ownList, headless, children }: { ownList: boolean; headless?: boolean; children: ReactNode }) {
	const fromPage = useAskAbout();
	const { inline, setEngaged } = useSearchChat(ownList, headless);
	const { setAttached } = useInlineChatDraftActions();
	const attach = useCallback(
		(item: AttachedItem) => {
			setAttached(item);
			setEngaged(true);
		},
		[setAttached, setEngaged],
	);
	return <AskAboutProvider value={fromPage && inline ? attach : fromPage}>{children}</AskAboutProvider>;
}
