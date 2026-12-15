"use client";

import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useLocale } from "next-intl";
import { useCallback, useState } from "react";

import type { ResearchUIMessage } from "@/lib/ai/agent";
import { createTextMessage, researchMessageParts, withLatestRequestContext } from "@/lib/ai/chat-messages";
import { chatRequestOptions, type ChatRequest } from "@/lib/ai/chat-request";
import { createResearchRequestContextSnapshot } from "@/lib/ai/request-context";
import { useInlineChatLayout } from "@/context/InlineChatLayout";
import { publicationReference } from "@/lib/publication-reference";
import type { AttachedItem } from "./AskAbout";

type Conversation = Chat<ResearchUIMessage>;
type Question = Omit<ChatRequest, "itemKey"> & { attached: AttachedItem | null };
type Session = Omit<Question, "locale"> & { greeting: string };

function createChat(greeting: string) {
	return new Chat<ResearchUIMessage>({
		transport: new DefaultChatTransport({ api: "/api/ai/chat" }),
		messages: [createTextMessage("assistant", greeting, "start")],
	});
}

export function useInlineChatHandle() {
	const { getInlineChat } = useInlineChatLayout();
	return useCallback(
		(modelId: string, greeting: string) => getInlineChat(modelId, () => createChat(greeting)),
		[getInlineChat],
	);
}

/** The message history and the request body must describe exactly the same filters. */
function questionDetails({ attached, searchContext, locale, mode, modelId }: Question) {
	return {
		context: createResearchRequestContextSnapshot({
			currentPublication: attached ? publicationReference(attached) : undefined,
			searchContext,
		}),
		options: chatRequestOptions({ itemKey: attached?.key, searchContext, locale, mode, modelId }),
	};
}

/** In a search field, the reader's text becomes the question. Keep only the other filters. */
export function sendQuestion(chat: Conversation, text: string, question: Question, from: "search" | "composer") {
	const { searchContext } = question;
	const { context, options } = questionDetails(from === "search" && searchContext
		? { ...question, searchContext: { ...searchContext, search: "" } }
		: question);
	return chat.sendMessage({ parts: researchMessageParts(chat.messages, context, text) }, options);
}

/** Each question and retry sees the current model, mode, attachment, language and filters. */
function useChatSession(chat: Conversation, { attached, mode, modelId, searchContext }: Session) {
	const { messages, status, error, clearError, setMessages } = useChat<ResearchUIMessage>({ throttle: 50, chat });
	const locale = useLocale();
	return {
		chat,
		messages,
		status,
		error,
		clearError,
		setMessages,
		sendMessageWithContext: useCallback(
			(text: string, from: "search" | "composer") =>
				sendQuestion(chat, text, { attached, locale, mode, modelId, searchContext }, from),
			[chat, attached, locale, mode, modelId, searchContext],
		),
		reload: useCallback(() => {
			const { context, options } = questionDetails({ attached, locale, mode, modelId, searchContext });
			setMessages(current => withLatestRequestContext(current, context));
			return chat.regenerate(options);
		}, [chat, attached, locale, mode, modelId, searchContext, setMessages]),
	};
}

/** The layout keeps this conversation across visits to publications. */
export function useInlineChatSession(session: Session) {
	const getInlineChat = useInlineChatHandle();
	const [chat] = useState(() => getInlineChat(session.modelId, session.greeting));
	return useChatSession(chat, session);
}

/** A window has its own conversation, separate from the library's results. */
export function useChatWindowSession(session: Session) {
	const [chat] = useState(() => createChat(session.greeting));
	return useChatSession(chat, session);
}
