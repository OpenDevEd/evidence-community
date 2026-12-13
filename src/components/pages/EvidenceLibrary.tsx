"use client";

import type { ReactNode } from "react";
import { useLocale } from "next-intl";
import CollectionsList, { LibraryHighlightsSlot } from "@/components/features/collections/CollectionsList";
import { getLangDir } from "rtl-detect";
import { twMerge } from "@/lib/tw-merge";
import PageContainer from "../layout/PageContainer";
import { useItemsList } from "@/hooks/useItemsList";
import ItemsList from "../features/items/ItemsList";
import { motion, useReducedMotion, type Transition } from "framer-motion";
import { useInlineChatLayout } from "@/context/InlineChatLayout";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";

function collectionTransitions(
	engaged: boolean,
	reducedMotion: boolean,
): { collapse: Transition; content: Transition } {
	if (reducedMotion)
		return { collapse: { duration: 0 }, content: { duration: 0 } };
	if (engaged)
		return {
			collapse: { duration: 0.45, ease: [0.16, 1, 0.3, 1] },
			content: { duration: 0.35, ease: "easeOut" },
		};
	return {
		collapse: {
			delay: 0.13,
			duration: 0.42,
			ease: [0.16, 1, 0.3, 1],
		},
		content: {
			delay: 0.2,
			type: "spring",
			bounce: 0.15,
			duration: 0.55,
		},
	};
}

function CollectionsSidebar({
	engaged,
	children,
}: {
	engaged: boolean;
	children: ReactNode;
}) {
	const isRTL = getLangDir(useLocale()) === "rtl";
	const prefersReducedMotion = Boolean(useReducedMotion());
	const direction = isRTL ? -1 : 1;
	const exitOffset = prefersReducedMotion ? 0 : direction * 48;
	const extent = engaged ? 0 : "auto";
	const hidden = engaged || undefined;
	const { collapse: collapseTransition, content: contentTransition } =
		collectionTransitions(engaged, prefersReducedMotion);
	return (
		<motion.div
			initial={false}
			animate={{
				width: extent,
				height: extent,
			}}
			transition={collapseTransition}
			inert={hidden}
			aria-hidden={hidden}
			style={{
				marginInlineEnd: engaged
					? "calc(-1 * var(--library-gap))"
					: "0rem",
			}}
			className={twMerge(
				"hidden shrink-0 lg:block transition-[margin-inline-end] duration-split ease-split motion-reduce:transition-none",
				!engaged && "delay-[130ms]",
				engaged && "pointer-events-none",
			)}
		>
			<motion.div
				initial={false}
				animate={
					engaged
						? { opacity: 0, x: exitOffset }
						: { opacity: 1, x: 0 }
				}
				transition={contentTransition}
				className="lg:w-[24rem] xl:w-[28.5rem]"
			>
				{children}
			</motion.div>
		</motion.div>
	);
}

function MainContent() {
	const props = useItemsList();
	const { engaged } = useInlineChatLayout();
	return (
		<>
			<CollectionsSidebar engaged={engaged}>
				<CollectionsList
					data={props.collectionsData}
					handleCheckboxChange={props.handleCheckboxChange}
					selectedCollections={props.selectedCollections}
					hierarchy={props.hierarchy}
					range={props.queryParams.range}
					handleRangeChange={props.handleRangeChange}
					facetDistribution={props.facetDistribution}
					queryParams={props.queryParams}
					handleInstitutionSelect={props.handleInstitutionSelect}
					handleCountrySelect={props.handleCountrySelect}
					handleTopicsChange={props.handleTopicsChange}
				/>
			</CollectionsSidebar>
			<ItemsList props={props} />
		</>
	);
}

export default function EvidenceLibrary({ highlights }: { highlights?: ReactNode }) {
	const { engaged } = useInlineChatLayout();
	const { theme } = useLibraryConfig();
	return (
		<PageContainer
			className={twMerge(
				"transition-page-space duration-split ease-split motion-reduce:transition-none",

				engaged && "overflow-visible pt-4 lg:pt-5 xl:pt-0",
				// The small header leaves this gap under itself as it scales
				// down; the wide one really shrinks, so the page keeps it.
				engaged && theme.layout === "wide" && "xl:pt-split",
			)}
		>
			<div className="flex gap-[var(--library-gap)] [--library-gap:2rem] xl:[--library-gap:2.5rem] flex-col lg:flex-row lg:[container-type:inline-size]">
				<LibraryHighlightsSlot value={highlights}>
					<MainContent />
				</LibraryHighlightsSlot>
			</div>
		</PageContainer>
	);
}
