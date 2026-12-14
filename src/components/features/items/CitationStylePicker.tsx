"use client";

import { useCallback, useId, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { useTranslations } from "next-intl";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { InputProps } from "@nextui-org/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/nextui/Popover";
import {
	ArrowDown01Icon,
	Search01Icon,
	Tick01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { Button } from "@/components/nextui/Button";
import { Input } from "@/components/nextui/Input";
import { Spinner } from "@/components/nextui/Spinner";
import { twMerge } from "@/lib/tw-merge";
import { useFocusedRange } from "@/hooks/useFocusedRange";
import { CITATION_FORMATS, type CitationStyle } from "@/lib/citation-formats";
import {
	loadCitationStyles,
	searchCitationStyles,
} from "@/lib/citation-styles";
import { TruncatedText } from "@/components/nextui/TruncatedText";

// The common BibTeX format and the catalogue's generic style share a saved ID.
function optionKey(style: CitationStyle) {
	return style.asset === undefined ? `common:${style.id}` : style.id;
}

function StyleOption({
	style,
	selected,
	active,
	onSelect,
	onFocus,
	id,
	index,
	count,
}: {
	style: CitationStyle;
	selected: boolean;
	active: boolean;
	onSelect: (style: CitationStyle) => void;
	onFocus: (index: number) => void;
	id: string;
	index: number;
	count: number;
}) {
	return (
		<button
			type="button"
			role="option"
			id={id}
			aria-selected={selected}
			aria-posinset={index + 1}
			aria-setsize={count}
			tabIndex={-1}
			onPointerMove={() => onFocus(index)}
			onMouseDown={(event) => event.preventDefault()}
			onClick={() => onSelect(style)}
			className={`flex min-h-10 w-full items-start gap-3 rounded-lg px-3 py-2 text-left text-sm leading-5 text-black/80 hover:bg-black/[0.04] dark:text-white/80 dark:hover:bg-white/[0.06] ${active ? "bg-black/[0.04] dark:bg-white/[0.06]" : ""}`}
		>
			<span className="min-w-0 flex-1 whitespace-normal break-words">
				{style.label}
			</span>
			{selected && (
				<HugeiconsIcon
					icon={Tick01Icon}
					className="mt-0.5 size-4 shrink-0 text-accent"
				/>
			)}
		</button>
	);
}

function StyleMenu({
	selectedKey,
	onSelect,
	excludeBibtex,
}: {
	selectedKey: string | undefined;
	onSelect: (style: CitationStyle) => void;
	excludeBibtex: boolean;
}) {
	// TanStack Virtual measures rows outside React; its instance must stay reactive.
	"use no memo";
	const t = useTranslations("ui");
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const scrollRef = useRef<HTMLDivElement>(null);
	const listId = useId();
	const { data, error, isLoading, mutate } = useSWR(
		"citation-styles",
		loadCitationStyles,
		{ revalidateOnFocus: false, revalidateIfStale: false },
	);
	const matches = useMemo(
		() => searchCitationStyles(data ?? CITATION_FORMATS, query).filter(style => !excludeBibtex || style.id !== "bibtex"),
		[data, query, excludeBibtex],
	);
	const rows = useMemo(() => {
		const entries = matches.map((style, index) => ({ style, index }));
		if (query.trim()) return entries;
		const common = entries.filter(
			(entry) => entry.style.asset === undefined,
		);
		const other = entries.filter(
			(entry) => entry.style.asset !== undefined,
		);
		return [
			{ heading: t("commonCitationStyles") },
			...common,
			...(other.length
				? [{ heading: t("otherCitationStyles") }, ...other]
				: []),
		];
	}, [matches, query, t]);
	const rowFor = (index: number) =>
		rows.findIndex((row) => "index" in row && row.index === index);
	// A new key function makes the virtualizer recalculate every row's position.
	const getItemKey = useCallback(
		(index: number) =>
			"style" in rows[index] ? optionKey(rows[index].style) : rows[index].heading,
		[rows],
	);
	const rangeExtractor = useFocusedRange(rowFor(active));
	const virtualizer = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scrollRef.current,
		estimateSize: (index) => ("heading" in rows[index] ? 32 : 40),
		getItemKey,
		overscan: 6,
		rangeExtractor,
	});
	const move = (index: number) => {
		const next = Math.max(0, Math.min(matches.length - 1, index));
		setActive(next);
		virtualizer.scrollToIndex(rowFor(next), { align: "auto" });
	};
	const onKeyDown = (event: Parameters<NonNullable<InputProps["onKeyDown"]>>[0]) => {
		if (event.key === "Escape") {
			// React Aria input handlers stop propagation unless explicitly continued.
			event.continuePropagation();
			return;
		}
		if (event.nativeEvent.isComposing || !matches.length) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			move(active + (event.key === "ArrowDown" ? 1 : -1));
		} else if (event.key === "Enter") {
			event.preventDefault();
			onSelect(matches[active]);
		}
	};
	return (
		<>
			<div className="shrink-0 p-2">
				<Input
					autoFocus
					size="sm"
					role="combobox"
					aria-label={t("searchCitationStyles")}
					placeholder={t("searchCitationStyles")}
					aria-expanded
					aria-autocomplete="list"
					aria-controls={listId}
					aria-activedescendant={
						matches[active]
							? `${listId}-${optionKey(matches[active])}`
							: undefined
					}
					value={query}
					onValueChange={(value) => {
						setQuery(value);
						setActive(0);
						virtualizer.scrollToOffset(0);
					}}
					onKeyDown={onKeyDown}
					startContent={
						<HugeiconsIcon
							icon={Search01Icon}
							className="size-4 shrink-0 text-black/40 dark:text-white/40"
						/>
					}
					classNames={{
						inputWrapper:
							"h-9 min-h-9 rounded-lg border-0 bg-black/[0.035] shadow-none dark:bg-white/[0.045]",
						input: "text-sm",
					}}
				/>
			</div>
			<div
				ref={scrollRef}
				role="listbox"
				id={listId}
				aria-label={t("citationStyle")}
				className="min-h-0 overflow-y-auto overscroll-contain px-1 pb-1"
				style={{
					height: Math.min(352, virtualizer.getTotalSize()),
					maxHeight: "50vh",
				}}
			>
				<div
					role="presentation"
					className="relative w-full"
					style={{ height: virtualizer.getTotalSize() }}
				>
					{virtualizer.getVirtualItems().map((virtual) => {
						const row = rows[virtual.index];
						return (
							<div
								key={virtual.key}
								data-index={virtual.index}
								ref={virtualizer.measureElement}
								role="presentation"
								className="absolute left-0 top-0 w-full"
								style={{
									transform: `translateY(${virtual.start}px)`,
								}}
							>
								{"heading" in row ? (
									<div className="px-3 pb-1 pt-3 text-xs font-medium text-black/50 dark:text-white/50">
										{row.heading}
									</div>
								) : (
									<StyleOption
										style={row.style}
										selected={selectedKey === virtual.key}
										active={active === row.index}
										id={`${listId}-${virtual.key}`}
										index={row.index}
										count={matches.length}
										onFocus={setActive}
										onSelect={onSelect}
									/>
								)}
							</div>
						);
					})}
				</div>
			</div>
			{isLoading && matches.length === 0 && (
				<div role="status" aria-label={t("loadingData")} className="flex justify-center px-4 py-3">
					<Spinner size="sm" aria-hidden="true" />
				</div>
			)}
			{error && (
				<div role="alert" className="px-4 py-3 text-sm">
					<p>{t("citationStylesFailed")}</p>
					<Button size="sm" onPress={() => void mutate()}>
						{t("retry")}
					</Button>
				</div>
			)}
			{!isLoading && !error && matches.length === 0 && (
				<p
					role="status"
					className="px-4 py-3 text-sm text-black/50 dark:text-white/50"
				>
					{t("noCitationStyles")}
				</p>
			)}
		</>
	);
}

export function CitationStylePicker({
	selected,
	onSelect,
	onOpen,
  excludeBibtex = false,
  className,
  isDisabled = false,
}: {
	selected: CitationStyle | undefined;
	onSelect: (style: CitationStyle) => void;
	onOpen?: () => void;
  excludeBibtex?: boolean;
  className?: string;
  isDisabled?: boolean;
}) {
	const t = useTranslations("ui");
	const [open, setOpen] = useState(false);
	return (
		<Popover
			isOpen={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) onOpen?.();
			}}
			placement="bottom-end"
			shouldCloseOnScroll={false}
			classNames={{ base: "max-h-[inherit]" }}
			motionProps={{ className: "max-h-[inherit]" }}
		>
			<PopoverTrigger>
				<Button
					size="sm"
          isDisabled={isDisabled}
					aria-label={
						selected
							? `${t("citationStyle")}: ${selected.label}`
							: t("citationStyle")
					}
					className={twMerge("h-8 min-h-8 min-w-24 max-w-40 sm:max-w-64 justify-between gap-3 rounded-lg px-2.5 text-sm font-normal shadow-none", className)}
				>
					<TruncatedText text={selected?.label ?? t("citationStyle")} />
					<HugeiconsIcon
						icon={ArrowDown01Icon}
						className="size-3.5 shrink-0 text-black/60 dark:text-white/60"
					/>
				</Button>
			</PopoverTrigger>
			<PopoverContent className="w-96 max-w-[calc(100vw-2rem)] max-h-[inherit] items-stretch overflow-hidden rounded-2xl border border-black/10 bg-white p-0 shadow-lg dark:border-white/10 dark:bg-secondary">
				{open && (
					<StyleMenu
						excludeBibtex={excludeBibtex}
						selectedKey={selected && optionKey(selected)}
						onSelect={(style) => {
							onSelect(style);
							setOpen(false);
						}}
					/>
				)}
			</PopoverContent>
		</Popover>
	);
}
