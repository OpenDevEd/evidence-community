"use client";

import type { Item } from "@/app/api/item/types";
import { useDisclosure } from "@nextui-org/react";
import { useTranslations } from "next-intl";
import { use, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { useLocalStorage } from "usehooks-ts";
import type { AIHistory } from "@/types/ai";
import type { PublicationAction } from "./AIDropdownItems";
import { useAIFeature } from "@/hooks/useAIFeature";
import type { useSelectedModel } from "@/hooks/useSelectedModel";
import ModelSelector from "./ModelSelector";
import { publicationPdfCitationSources } from "@/lib/ai/citations";
import { CitedPublications } from "../markdown/Citation";
import GenerativeModal from "../modals/GenerativeModal";
import { AskAboutConversation } from "./AskAbout";

function randomUUID() {
	return (
		Math.random().toString(36).substring(2, 15) +
		Math.random().toString(36).substring(2, 15)
	);
}

function saveHistoryEntry(
	previous: Record<string, AIHistory[]>,
	feature: string,
	entry: AIHistory,
) {
	const history = previous[feature] ?? [];
	const exists = history.some(({ id }) => id === entry.id);
	const next = exists
		? history.map((item) =>
				item.id === entry.id
					? { ...item, content: entry.content }
					: item,
			)
		: [entry, ...history];
	return { ...previous, [feature]: next };
}

export type PublicationActions = Record<PublicationAction, () => void>;

/** The actions are ready with the record. Mount the dialogs on first open and keep their history. */
export function PublicationDialogs({ ref, item, model, opened }: {
	ref: Ref<PublicationActions>;
	item: Item;
	model: ReturnType<typeof useSelectedModel>;
	opened: boolean;
}) {
	const t = useTranslations("ai");
	const { selectedModelId, setSelectedModelId } = model;
	const [id, setId] = useState(randomUUID);
	const [histories, setHistories] = useLocalStorage<
		Record<string, AIHistory[]>
	>(`ai-history-v2`, {});

	const updateHistory = (prompt: string, completion: string, id: string) => {
		if (!selectedModelId) return;
		setHistories((previous) =>
			saveHistoryEntry(previous, prompt, {
				id,
				content: completion,
				date: new Date(),
				title: item.title ?? "",
				key: item.key,
				modelId: selectedModelId,
			}),
		);
	};

	const summaryFeature = useAIFeature("summarize", id, updateHistory, item.key, selectedModelId);
	const explainFeature = useAIFeature("explain", id, updateHistory, item.key, selectedModelId);
	const change = useDisclosure();
	useImperativeHandle(ref, () => ({
		change: change.onOpen,
		summarize: summaryFeature.onPress,
		explain: explainFeature.onPress,
	}));
	const hasConversation = use(AskAboutConversation);

	const handleModelChange = (modelId: string) => {
		setSelectedModelId(modelId);
		[summaryFeature, explainFeature].forEach((feature) => {
			feature.setCompletion("");
		});
		setId(crypto.randomUUID());
	};
	const pdfSources = useMemo(
		() => publicationPdfCitationSources(item.key, item.attachmentsData),
		[item.key, item.attachmentsData],
	);
	if (!opened) return null;
	return (
		<>
			<ModelSelector
				isOpen={change.isOpen}
				onOpenChange={change.onOpenChange}
				selectedModelId={selectedModelId}
				onModelChange={handleModelChange}
				hasConversation={hasConversation}
			/>
			<CitedPublications value={{ [item.key]: item }}>
				{[summaryFeature, explainFeature].map((feature) => (
					<GenerativeModal
						key={feature.key}
						feature={feature}
						title={t(feature.key)}
						history={histories[feature.key] ?? []}
						setHistory={(history) =>
							setHistories((previous) => ({
								...previous,
								[feature.key]: history,
							}))
						}
						id={id}
						currentTitle={item.title ?? ""}
						currentKey={item.key}
						currentModelId={selectedModelId}
						onClearCurrent={() => feature.setCompletion("")}
						pdfSources={pdfSources}
					/>
				))}
			</CitedPublications>
		</>
	);
}
