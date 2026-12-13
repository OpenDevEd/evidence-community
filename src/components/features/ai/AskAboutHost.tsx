"use client";

import { useCallback, useState, type ReactNode } from "react";
import { ChatWindow, useChatWindowVisibility } from "./ChatWindow";

import { useLibraryFeature } from "@/context/LibraryConfigProvider";
import { useSelectedModel } from "@/hooks/useSelectedModel";
import { usePathname } from "@/i18n/routing";
import { ADMIN_HOME_PATH } from "@/lib/runtime-routing";
import { AskAboutConversation, AskAboutProvider, type AttachedItem } from "./AskAbout";

/**
 * The full-screen chat a public page opens about a publication. The first
 * publication opens it; later ones are attached to the same conversation, which
 * outlives closing the window. The attachment is kept here, so it survives a
 * change of model, which starts the conversation again. The admin has no chat,
 * and neither does a library with AI off, so there nothing offers to ask.
 */
export function AskAboutHost({ children }: { children: ReactNode }) {
	const isAdmin = usePathname().startsWith(ADMIN_HOME_PATH);
	const isAIEnabled = useLibraryFeature("ai");
	const { selectedModelId, setSelectedModelId } = useSelectedModel();
	const [attached, setAttached] = useState<AttachedItem | null>(null);
	const { open, opened, isOpen, onOpenChange } = useChatWindowVisibility();
	// A conversation belongs to the model it was had with: another model starts the window again.
	const [conversation, setConversation] = useState<{ modelId: string | null; started: boolean }>({ modelId: null, started: false });
	const askAbout = useCallback((item: AttachedItem) => {
		setAttached(item);
		open();
	}, [open]);
	const available = !isAdmin && isAIEnabled && Boolean(selectedModelId);
	const hasConversation = conversation.started && conversation.modelId === selectedModelId;

	return (
		<AskAboutProvider value={available ? askAbout : null}>
			<AskAboutConversation value={hasConversation}>
				{children}
				{available && opened && (
					<ChatWindow
						key={selectedModelId}
						isOpen={isOpen}
						onOpenChange={onOpenChange}
						publication={attached}
						onPublicationChange={setAttached}
						modelId={selectedModelId}
						onModelChange={setSelectedModelId}
						onConversationStateChange={started => setConversation({ modelId: selectedModelId, started })}
					/>
				)}
			</AskAboutConversation>
		</AskAboutProvider>
	);
}
