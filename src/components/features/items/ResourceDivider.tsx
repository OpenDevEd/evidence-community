import { twMerge } from "@/lib/tw-merge";

/**
 * The bar between two parts of a record's byline. Before a mark (Coming soon, Internal, Retracted) it shows only on a wide
 * card: on a narrow one the mark takes a line of its own, and the bar would end the line above.
 */
export default function ResourceDivider({ beforeMark = false }: { beforeMark?: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={twMerge("whitespace-pre text-black/80 dark:text-white/60", beforeMark && "hidden @[720px]:inline")}
		>
			{" | "}
		</span>
	);
}
