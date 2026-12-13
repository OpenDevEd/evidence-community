"use client";

import { useTranslations } from "next-intl";
import { Spinner } from "@/components/nextui/Spinner";

import { Button } from "@/components/nextui/Button";
import { useTopicTree } from "@/lib/topics/client";
import type { TopicTree } from "@/lib/topics/contract";
import { TopicHoverCard } from "./TopicHoverCard";
import { ItemPropertyRowWrapper } from "@/components/features/newlib/ItemPropertyRow";

export function ItemTopics({
	topicIds,
	topics,
}: {
	topicIds: readonly string[];
	topics: TopicTree | undefined;
}) {
	const t = useTranslations("topics");
	// The record brings its topic names. The list's copy of a record does not, so it uses the library's tree.
	const tree = useTopicTree({ enabled: !topics });
	const names = topics ?? tree.data;
	const ids = [...new Set(topicIds)].sort();

	if (!ids.length) return null;

	const byId = new Map(names?.nodes.map((node) => [node.id, node]));

	return (
		<section id="topics" aria-label={t("topics")} className="scroll-mt-24">
			<ItemPropertyRowWrapper title={t("topics")}>
			{names ? (
				<div className="flex flex-wrap gap-2">
					{ids.flatMap((id) => {
						const topic = byId.get(id);
						return topic ? (
							<TopicHoverCard
								key={id}
								publicBaseUrl={names.publicBaseUrl}
								topic={topic}
							/>
						) : [];
					})}
				</div>
			) : tree.error ? (
				<div
					role="status"
					className="flex items-center gap-2 text-sm text-black/60 dark:text-white/60"
				>
					<span>{t("couldNotLoadTopics")}</span>
					<Button
						size="xs"
						variant="transparent"
						onPress={() => void tree.mutate()}
					>
						{t("tryAgain")}
					</Button>
				</div>
			) : (
				<Spinner color="primary" size="sm" aria-label={t("loadingTopics")} />
			)}
			</ItemPropertyRowWrapper>
		</section>
	);
}
