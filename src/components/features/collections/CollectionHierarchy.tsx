import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import type { Collection } from "@/app/api/collections/types";
import { Checkbox } from "@/components/nextui/Checkbox";
import type { collectionSelection } from "@/lib/collections";
import { useMemo, memo } from "react";
import { useFormatter } from "next-intl";
import { shareOf } from "./ResultsOverview";
import { barWidth } from "./SidebarCard";
interface CollectionHierarchyProps {
	collectionData: Collection;
	selection: ReturnType<typeof collectionSelection>;
	onCheckboxChange: (key: string) => void;
	counts: Record<string, number>;
	/** How many results there are, for each row's share of them. */
	total?: number;
	/** The largest count among this row and its siblings, which its bar is measured against. */
	largest?: number;
}

function CollectionHierarchy({
	collectionData,
	selection,
	onCheckboxChange,
	counts,
	total,
	largest = 1,
}: CollectionHierarchyProps) {
	const format = useFormatter();
	const level = collectionData.level ?? 0;
	const isSelected = selection.selected.has(collectionData.key);
	const count = counts[collectionData.key] || 0;
	const show = isSelected || (level !== 0 && count > 0);
	const hasChildren = Boolean(collectionData.children?.length);
	const showChildren = level === 0 || selection.open.has(collectionData.key);
	const children = useMemo(() => {
		if (!showChildren || !collectionData.children) return [];
		return [...collectionData.children].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
	}, [showChildren, collectionData.children]);
	const childLargest = children.reduce((max, child) => Math.max(max, counts[child.key] || 0), 1);

	// The first level and a chosen root sit flush. Each deeper row gives up its indent in width.
	const indent = `${Math.max(0, level - 1) * 16}px`;
	const checkboxStyle = { marginInlineStart: indent, width: `calc(100% - ${indent})` };
	const checkboxSize = collectionData.parentCollection === collectionData.originalFacet ? "lg" : undefined;

	return (
		<>
			{show && (
				<Checkbox
					size={checkboxSize}
					isSelected={isSelected}
					onValueChange={() => onCheckboxChange(collectionData.key)}
					style={checkboxStyle}
					className="collection"
					classNames={{
						base: "w-full max-w-full",
						label: "min-w-0 flex-1 text-black/60 dark:text-white/60",
					}}
				>
					<span className="flex w-full min-w-0 flex-col gap-1.5">
						<span className="flex min-w-0 items-baseline gap-2">
							<span className="min-w-0 flex-1">
								{collectionData.name}
								{hasChildren && (
									<span className="dark:opacity-75 ltr:ml-2 rtl:mr-2 inline-block translate-y-0.5">
										<HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
									</span>
								)}
							</span>
							{total ? <span className="shrink-0 text-xs tabular-nums">{shareOf(format, count, total)}</span> : null}
							<span className="min-w-8 shrink-0 text-right text-sm font-semibold tabular-nums text-black dark:text-white">{format.number(count)}</span>
						</span>
						<span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-accent/10">
							<span className="block h-full rounded-full bg-accent/70" style={{ width: barWidth(count, largest) }} />
						</span>
					</span>
				</Checkbox>
			)}
			{children.map((child) => (
				<CollectionHierarchy
					key={child.key}
					collectionData={child}
					selection={selection}
					onCheckboxChange={onCheckboxChange}
					counts={counts}
					total={total}
					largest={childLargest}
				/>
			))}
		</>
	);
}

export default memo(CollectionHierarchy);
