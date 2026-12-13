"use client";

import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { CompassIcon, GridViewIcon, HelpCircleIcon, ListViewIcon } from "@hugeicons/core-free-icons";
import { SkipLink } from "@/components/layout/SkipLink";

import { Button } from "@/components/nextui/Button";
import ExploreModal from "@/components/features/collections/ExploreModal";
import { Card } from "@/components/nextui/Card";
import { Switch } from "@/components/nextui/Switch";
import { useDisclosure } from "@nextui-org/react";
import { Spinner } from "@/components/nextui/Spinner";
import { Tooltip } from "@/components/nextui/Tooltip";
import { type ComponentProps, type ReactNode, use } from "react";
import { Skeleton } from "@/components/nextui/Skeleton";
import HelpModal from "@/components/features/modals/HelpModal";
import { useFormatter, useTranslations } from "next-intl";
import { twMerge } from "@/lib/tw-merge";
import type { useItemsList } from "@/hooks/useItemsList";
import { ItemsContext } from "@/context/ItemsContext";
import {
	ScopeComponent,
	SortComponent,
} from "@/components/features/resources/LibrarySearchSelects";
import { SearchBar } from "@/components/features/SearchBar";
import { useModEnterHint } from "@/hooks/useShortcutHints";
import { AskAIButton } from "@/components/features/ai/AskAIButton";

function ResultsCount({ countLabel }: { countLabel: ReactNode }) {
	const itemsContext = use(ItemsContext);
	const t = useTranslations("ui");
	const formatter = useFormatter();
	const empty = !itemsContext.isItemsLoading && itemsContext.itemsData?.items.length === 0;

	return (
		<Skeleton
			isLoaded={
				!!itemsContext.itemsData || !!itemsContext.itemsError
			}
			className="flex h-10 lg:h-12 items-center flex-1 rounded-2xl"
		>
			{!itemsContext.itemsError && (
				<h2
					suppressHydrationWarning
					className="text-black dark:text-white/80 text-lg leading-none flex items-center whitespace-pre relative"
				>
					<div className="flex flex-col md:flex-row md:items-center items-start md:gap-2 whitespace-normal">
						{countLabel ||
							t.rich("resourcesCount", {
								count: formatter.number(empty ? 0 : itemsContext.itemsData?.totalItems || 0),
								number: (chunks) => (
									<span
										suppressHydrationWarning
										className="text-2xl leading-6"
									>
										{chunks}{" "}
									</span>
								),
							})}
					</div>
					{itemsContext.isItemsFetching && (
						<div className="flex items-center !size-0 absolute ltr:-right-4 rtl:-left-4 translate-x-full">
							<Spinner
								color="primary"
								size="sm"
								className="opacity-60 absolute"
							/>
						</div>
					)}
				</h2>
			)}
		</Skeleton>
	);
}

/** The search field and the filters beside it. */
function LibraryFilters({
	askAI,
	extraFilters,
	itemsContext,
}: {
	askAI?: ComponentProps<typeof SearchBar>["onAsk"];
	extraFilters: ReactNode;
	itemsContext: ReturnType<typeof useItemsList>;
}) {
	// The server does not know the reader's keyboard, so the hint waits.
	const shortcutHint = useModEnterHint();

	if (itemsContext.config.interactionsStyle === "one-line") {
		return (
			<ScopeComponent itemsContext={itemsContext} />
		);
	}

	return (
		<section
			role="search"
			className="flex flex-col gap-4 lg:flex-row"
		>
			<SearchBar
				handleSearchChange={itemsContext.handleSearchChange}
				onSearchAgain={() => void itemsContext.revalidateResults()}
				onTyped={itemsContext.noteTypedSearch}
				search={itemsContext.queryParams.search}
				focusOnRequest
				// Asking uses the text as a question, so it must not stay
				// behind as a filter as well. It only leaves the field once
				// the chat has taken it.
				onAsk={askAI}
				trailing={
					askAI && shortcutHint
						? (ask: () => void) => (
								<AskAIButton hint={shortcutHint} onAsk={ask} />
							)
						: undefined
				}
			/>
			<ScopeComponent itemsContext={itemsContext} />
			{extraFilters}
		</section>
	);
}

export function ContentInteractions({
	askAI,
	header,
	headless,
	extraFilters,
	countLabel,
	abstract,
	onAbstractChange,
	view,
	setView,
}: {
	header?: ReactNode;
	/** Something above the list draws its heading, sort and search options, as the map's results panel does. */
	headless?: boolean;
	extraFilters: ReactNode;
	countLabel: ReactNode;
	abstract: boolean;
	onAbstractChange: (abstract: boolean) => void;
	view: string;
	setView: (view: string) => void;
	/** Hand the text in the search field to the assistant instead. */
	askAI?: ComponentProps<typeof SearchBar>["onAsk"];
}) {
	const itemsContext = use(ItemsContext);
	const t = useTranslations("ui");

	const {
		isOpen: isExploreOpen,
		onOpen: onExploreOpen,
		onOpenChange: onExploreOpenChange,
	} = useDisclosure();
	const {
		isOpen: isHelpOpen,
		onOpen: onHelpOpen,
		onOpenChange: onHelpOpenChange,
	} = useDisclosure();

	return (
		<div className="flex flex-col gap-4">
			{!headless && (
				<>
				{/* Header with title and explore button */}
				<div className="flex w-full flex-col lg:flex-row lg:justify-between lg:items-end min-h-24 lg:min-h-12 gap-4 relative">
					<div className="min-w-0 w-full lg:w-auto min-h-10 lg:min-h-12 flex flex-1 flex-wrap items-end gap-4">
						<SkipLink href="#collections">
							{t("goToFilters")}
						</SkipLink>
						<h1 className="min-w-[min(8rem,100%)] flex-1 text-black dark:text-white/60 font-medium text-2xl lg:text-3xl">
							{header || t("searchTitle")}
						</h1>
						{/* Explore browses the library's filters, which a reader's list does not have. */}
						{!itemsContext.userData && (
							<>
								<Button
									startContent={
										<HugeiconsIcon icon={CompassIcon} className="size-6 shrink-0" />
									}
									className="lg:hidden shrink-0 ml-auto rtl:ml-0 rtl:mr-auto h-10"
									onPress={onExploreOpen}
								>
									{t("explore")}
								</Button>
								<ExploreModal
									isOpen={isExploreOpen}
									onOpenChange={onExploreOpenChange}
								/>
							</>
						)}
					</div>
					<div className="flex flex-wrap gap-4 min-h-10 lg:min-h-12 shrink-0 justify-end">
						<Button
							className="h-10 lg:h-12 shrink-0 font-medium text-base !p-0"
							isIconOnly
							onPress={onHelpOpen}
							aria-label={t("helpAriaLabel")}
						>
							<HugeiconsIcon
								icon={HelpCircleIcon}
								aria-label={t("helpIconAriaLabel")}
								className="size-6"
							/>
						</Button>
						<HelpModal
							isOpen={isHelpOpen}
							onOpenChange={onHelpOpenChange}
						/>
						<SortComponent itemsContext={itemsContext} />
					</div>
				</div>

				<LibraryFilters
					askAI={askAI}
					extraFilters={extraFilters}
					itemsContext={itemsContext}
				/>
				</>
			)}

			{/* Results count and view controls */}
			<section className="flex flex-wrap justify-between min-h-10 lg:min-h-12 gap-x-8 gap-y-4">
				<ResultsCount countLabel={countLabel} />
				<section
					className={twMerge(
						"flex gap-4",
						itemsContext.config.interactionsStyle === "multi-line"
							? "lg:min-w-72"
							: "flex-1",
					)}
				>
					<Card className="h-10 lg:h-12 flex items-center justify-center flex-1 min-w-0 px-0">
						<div className="px-3">
							<Switch
								size="sm"
								isSelected={abstract}
								onValueChange={onAbstractChange}
								classNames={{
									base: "flex-row-reverse",
								}}
							>
								{t("abstract")}
							</Switch>
						</div>
					</Card>
					{!itemsContext.config.disableViewSwitch && (
						<div className="hidden lg:flex gap-0 w-28">
							<Button
								color={
									view === "list" ? "tertiary" : "secondary"
								}
								isIconOnly
								className="!p-0 ltr:rounded-r-none rtl:rounded-l-none flex-1"
								onPress={() => setView("list")}
								aria-label={t("viewAsListAriaLabel")}
							>
								<HugeiconsIcon
									icon={ListViewIcon}
									aria-label={t("viewAsListAriaLabel")}
									className="size-5"
								/>
							</Button>
							<Button
								color={
									view === "grid" ? "tertiary" : "secondary"
								}
								isIconOnly
								className="!p-0 ltr:rounded-l-none rtl:rounded-r-none flex-1"
								onPress={() => setView("grid")}
								aria-label={t("viewAsGridAriaLabel")}
							>
								<HugeiconsIcon
									icon={GridViewIcon}
									aria-label={t("viewAsGridAriaLabel")}
									className="size-5"
								/>
							</Button>
						</div>
					)}
				</section>
			</section>
		</div>
	);
}
