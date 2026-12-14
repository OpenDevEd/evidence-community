"use client";

import * as HoverCardPrimitive from "@radix-ui/react-hover-card";
import { createContext, use, useState, type ComponentProps, type PointerEvent } from "react";
import { mergeProps } from "react-aria";
import { onMousePause } from "@/lib/prepare-control";
import { HOVER_CARD_CLOSE_DELAY, HOVER_CARD_DELAY } from "@/components/nextui/Tooltip";
import { twMerge } from "@/lib/tw-merge";

// Adapted from Vercel AI Elements' Inline Citation component. The project uses
// its own design tokens rather than shadcn's Badge/HoverCard wrappers, while
// retaining the same composable citation/card structure.
export type InlineCitationProps = ComponentProps<"span">;

export function InlineCitation({
	className,
	...props
}: InlineCitationProps) {
	return (
		<span
			className={twMerge("group/citation inline-flex align-middle", className)}
			{...props}
		/>
	);
}

export type InlineCitationCardProps = ComponentProps<
	typeof HoverCardPrimitive.Root
>;

const MousePreview = createContext<(ReturnType<typeof onMousePause> & {
	onPointerEnter: (event: PointerEvent) => void;
}) | null>(null);

export function InlineCitationCard({
	openDelay = HOVER_CARD_DELAY,
	closeDelay = HOVER_CARD_CLOSE_DELAY,
	open: controlled,
	defaultOpen = false,
	onOpenChange,
	children,
	...props
}: InlineCitationCardProps) {
	const [local, setLocal] = useState(defaultOpen);
	const open = controlled ?? local;
	function change(next: boolean) {
		if (controlled === undefined) setLocal(next);
		onOpenChange?.(next);
	}

	// A preview fetches the publication when it opens. Wait for a mouse pause
	// instead of opening on scroll. Radix handles focus, pen and the handoff
	// between an open card and its link.
	const mouse = {
		...onMousePause(() => change(true), openDelay),
		onPointerEnter(event: PointerEvent) {
			if (!open && event.pointerType === "mouse") event.preventDefault();
		},
	};
	return (
		<HoverCardPrimitive.Root
			open={open}
			onOpenChange={change}
			openDelay={openDelay}
			closeDelay={closeDelay}
			{...props}
		>
			<MousePreview value={mouse}>{children}</MousePreview>
		</HoverCardPrimitive.Root>
	);
}

export type InlineCitationCardTriggerProps = ComponentProps<
	typeof HoverCardPrimitive.Trigger
>;

export function InlineCitationCardTrigger(
	{ children, ...props }: InlineCitationCardTriggerProps,
) {
	return (
		<HoverCardPrimitive.Trigger asChild {...mergeProps(props, use(MousePreview))}>
			{children}
		</HoverCardPrimitive.Trigger>
	);
}

export type InlineCitationCardBodyProps = ComponentProps<
	typeof HoverCardPrimitive.Content
>;

export function InlineCitationCardBody({
	className,
	sideOffset = 8,
	align = "start",
	children,
	...props
}: InlineCitationCardBodyProps) {
	return (
		<HoverCardPrimitive.Portal>
			{/* React Aria modals otherwise treat clicks in this portal as outside clicks. */}
			<HoverCardPrimitive.Content
				align={align}
				collisionPadding={12}
				sideOffset={sideOffset}
				className={twMerge(
					"z-hover-card w-80 origin-hover-card rounded-2xl border border-black/[0.08] bg-white p-0 text-black shadow-xl outline-none duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-reduce:animate-none dark:border-white/10 dark:bg-card dark:text-white",
					className,
				)}
				{...props}
				data-react-aria-top-layer=""
			>
				{children}
			</HoverCardPrimitive.Content>
		</HoverCardPrimitive.Portal>
	);
}

export type InlineCitationSourceProps = ComponentProps<"div">;

export function InlineCitationSource({
	className,
	...props
}: InlineCitationSourceProps) {
	return <div className={twMerge("space-y-1", className)} {...props} />;
}
