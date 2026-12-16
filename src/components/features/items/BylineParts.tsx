import { Fragment, type ReactNode } from "react";
import { twMerge } from "@/lib/tw-merge";

/** One part of a record's byline. A mark (Coming soon, Internal, Retracted) takes a line of its own on a narrow card. */
export type BylinePart = { key: string; node: ReactNode; mark?: boolean };

/**
 * The bar between two parts of a record's byline. Before a mark it shows only on a wide card: on a narrow one the mark
 * takes a line of its own, and the bar would end the line above.
 */
function BylineDivider({ beforeMark = false }: { beforeMark?: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={twMerge("whitespace-pre text-black/80 dark:text-white/60", beforeMark && "hidden @[720px]:inline")}
		>
			{" | "}
		</span>
	);
}

/**
 * A record's byline, the same on its card, its hover preview and the search's suggestions: only the parts the record
 * has, with a bar between each two, so no bar is missing, doubled or left at either end.
 */
export function BylineParts({ parts }: { parts: BylinePart[] }) {
	return parts.map((part, index) => (
		<Fragment key={part.key}>
			{index > 0 && <BylineDivider beforeMark={part.mark} />}
			{part.node}
		</Fragment>
	));
}
