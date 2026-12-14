"use client";

import { prepareControl } from "@/lib/prepare-control";
import type { Item } from "@/app/api/item/types";
import { Button } from "@/components/nextui/Button";
import {
	Dropdown,
	DropdownItem,
	DropdownTrigger,
	DropdownMenu,
} from "@nextui-org/react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import useSWRImmutable from "swr/immutable";
import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { SparklesIcon } from "@hugeicons/core-free-icons";
import { MotionConfig } from "framer-motion";
import { AI_DROPDOWN_ITEMS } from "@/components/features/ai/AIDropdownItems";
import { useSelectedModel } from "@/hooks/useSelectedModel";
import { attachedItem, useAskAbout } from "@/components/features/ai/AskAbout";
import { prepareChatText } from "@/components/features/ai/ChatMarkdown";
import type { PublicationActions } from "../ai/PublicationDialogs";
import { usePendingAction } from "../ai/usePendingAction";

function AiMenu({
	ariaLabel,
	items,
	label,
	onOpen,
}: {
	ariaLabel: string;
	items: ReturnType<typeof AI_DROPDOWN_ITEMS>;
	label: string;
	onOpen: () => void;
}) {
	return (
		<Dropdown
			classNames={{ content: "bg-white dark:bg-secondary" }}
			onOpenChange={(open) => { if (open) onOpen(); }}
		>
			<DropdownTrigger>
				<Button
					aria-label={ariaLabel}
					{...prepareControl(prepareChatText)}
					size="sm"
				>
					<HugeiconsIcon icon={SparklesIcon} />
					{label}
				</Button>
			</DropdownTrigger>
			<DropdownMenu
				items={items}
				itemClasses={{
					base: "data-[hover]:bg-accent dark:data-[hover]:bg-accent data-[hover]:text-white dark:data-[hover]:text-white",
				}}
			>
				{(item) => (
					<DropdownItem
						key={item.key}
						description={item.description}
						onPress={item.onPress}
						startContent={item.startContent}
						className="gap-4"
					>
						{item.label}
					</DropdownItem>
				)}
			</DropdownMenu>
		</Dropdown>
	);
}

export default function AiWrapper({ item }: { item: Item }) {
	const t = useTranslations("ai");
	const tUI = useTranslations("ui");
	const model = useSelectedModel();
	const askAbout = useAskAbout();
	const publication = attachedItem(item);
	const [opened, setOpened] = useState(false);
	const { data: Dialogs, error, mutate } = useSWRImmutable("publication-dialogs", () =>
		import("../ai/PublicationDialogs").then(module => module.PublicationDialogs),
	);
	const { connect, dispatch } = usePendingAction<PublicationActions>(JSON.stringify([item.key, model.selectedModelId]));
	const items = AI_DROPDOWN_ITEMS(
		t,
		model.modelPresentation,
		action => dispatch(actions => actions[action]()),
		askAbout && publication ? () => askAbout(publication) : null,
	);

	return (
		<MotionConfig reducedMotion="user">
			<div>
				<div className="flex items-center justify-center">
					{Dialogs && <Dialogs ref={connect} item={item} model={model} opened={opened} />}
					<AiMenu
						ariaLabel={tUI("aiMenuAriaLabel")}
						items={items}
						label={t("askAI")}
						onOpen={() => {
							if (error) void mutate();
							setOpened(true);
							prepareChatText();
						}}
					/>
				</div>
			</div>
		</MotionConfig>
	);
}
