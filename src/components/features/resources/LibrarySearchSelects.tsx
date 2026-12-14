"use client";

import { HugeiconsIcon, type IconSvgElement } from "@/components/icons/Hugeicon";
import { BookSearchIcon, Sorting01Icon } from "@hugeicons/core-free-icons";
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { twMerge } from "@/lib/tw-merge";
import { Select } from "@/components/nextui/Select";
import { SelectItem } from "@/components/nextui/SelectItem";
import { offeredSorts } from "@/lib/search-query";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";
import { getRuntimeSearchScopeOptions } from "@/config/library-config/search";
import type { useItemsList } from "@/hooks/useItemsList";

export function DropDownIcon({
	Icon,
	className,
	label,
}: {
	Icon: IconSvgElement;
	className?: string;
	label?: string;
}) {
	return (
		<div className="size-8 bg-white/10 rounded-full p-2 aspect-square shrink-0">
			<HugeiconsIcon
				icon={Icon}
				className={twMerge("w-full h-full", className)}
				aria-label={label}
			/>
		</div>
	);
}

const genericSelectClassNames = {
	base: "!mt-0",
	mainWrapper: "h-10 lg:h-full",
	label: "hidden",
};

export function SortComponent({
	itemsContext,
}: {
	itemsContext: ReturnType<typeof useItemsList>;
}) {
	return (
		<SortSelect
			sort={itemsContext.queryParams.sort}
			onChange={itemsContext.handleSortChange}
			classNames={{
				...genericSelectClassNames,
				base: twMerge(genericSelectClassNames.base, itemsContext.config.interactionsStyle === "one-line"
					? "flex-1 max-w-full min-w-0 lg:min-w-56"
					: "flex-1 max-w-full lg:flex-none lg:w-56 lg:max-w-56 shrink-0"),
			}}
		/>
	);
}

export function SortSelect({ sort, onChange, classNames }: {
	sort: string;
	onChange: (keys: Set<string>) => void;
	classNames: typeof genericSelectClassNames;
}) {
	const t = useTranslations("searchControls");
	const tSorts = useTranslations("sorts");
	const config = useLibraryConfig();

	return (
		<Select
			startContent={<DropDownIcon label={t("sortIcon")} Icon={Sorting01Icon} />}
			selectedKeys={[sort]}
			onSelectionChange={(keys) => {
				if (keys !== "all") onChange(new Set(Array.from(keys, String)));
			}}
			selectorIcon={<div className="hidden" />}
			classNames={{
				...classNames,
				// Use the hidden arrow's space and let a long translation wrap.
				innerWrapper: "w-full",
				value: "whitespace-normal leading-tight",
			}}
			label={t("sortBy")}
			labelPlacement="outside"
		>
			{offeredSorts(config).map(({ key }) => (
				<SelectItem aria-label={tSorts(key)} key={key}>
					{tSorts(key)}
				</SelectItem>
			))}
		</Select>
	);
}

export function ScopeComponent({
	itemsContext,
}: {
	itemsContext: ReturnType<typeof useItemsList>;
}) {
	const t = useTranslations("searchControls");
	const tScopes = useTranslations("scopes");
	const { search } = useLibraryConfig();
	const scopeOptions = useMemo(
		() => getRuntimeSearchScopeOptions(search),
		[search],
	);

	return (
		<Select
			startContent={
				<DropDownIcon label={t("scopeIcon")} Icon={BookSearchIcon} />
			}
			color="tertiary"
			selectedKeys={
				itemsContext.queryParams.scope && [
					itemsContext.queryParams.scope,
				]
			}
			onSelectionChange={itemsContext.handleScopeChange as any}
			items={scopeOptions}
			selectorIcon={<div className="hidden"></div>}
			classNames={{
				// On its own line (the map's list) the scope has the whole
				// row, so its label is not cut short.
				base: twMerge(
					"max-w-full",
					itemsContext.config.interactionsStyle !== "one-line" &&
						"lg:max-w-72",
					genericSelectClassNames.base,
				),
				mainWrapper: twMerge(
					"h-10 lg:h-full",
					genericSelectClassNames.mainWrapper,
				),
				label: twMerge("", genericSelectClassNames.label),
			}}
			label={t("searchScope")}
			labelPlacement="outside"
		>
			{(item: any) => {
				return (
					<SelectItem aria-label={tScopes(item.key)} key={item.key}>
						{tScopes(item.key)}
					</SelectItem>
				);
			}}
		</Select>
	);
}
