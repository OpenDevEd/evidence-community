import type { AIModelPresentation } from "@/constants/ai";
import type { PublicationFeature } from "@/lib/ai/schemas";
import type { useTranslations } from "next-intl";
import React from "react";

export type PublicationAction = "change" | PublicationFeature;

export const AI_DROPDOWN_ITEMS = (
    t: ReturnType<typeof useTranslations<"ai">>,
    presentation: AIModelPresentation,
    select: (action: PublicationAction) => void,
    ask: (() => void) | null,
) => {
    return [
        {
            key: "change",
            label: t("change"),
            description: t("changeDescription", {
                model: presentation.name,
            }),
            startContent: (
                <div
                    key={presentation.name}
                    className="size-8 shrink-0 bg-accent p-1.5 rounded"
                >
                    {React.createElement(presentation.icon, {
                        className: "h-full w-full invert",
                    })}
                </div>
            ),
            onPress: () => select("change"),
        },
        {
            key: "summary",
            label: t("summarize"),
            description: t("summarizeDescription"),
            onPress: () => select("summarize"),
        },
        {
            key: "explain",
            label: t("explain"),
            description: t("explainDescription"),
            onPress: () => select("explain"),
        },
        ...(ask ? [{
            key: "chat",
            label: t("askAI"),
            description: t("chatDescription"),
            onPress: ask,
        }] : []),
    ];
};
