import type { ComponentProps } from "react";
import { tv } from "@nextui-org/react";

const placeholder = tv({
	slots: {
		base: "group transition-background skeleton-base",
		content: "skeleton-content",
	},
	variants: { neutral: { false: { base: "skeleton-default" } } },
});

type Props = ComponentProps<"div"> & {
	isLoaded?: boolean;
	classNames?: { content?: string };
	/** Keep the original NextUI colours and shimmer direction. */
	neutral?: boolean;
};

/**
 * Until it has loaded, what a skeleton covers is drawn invisible, such as a count of zero before the real one. Inert,
 * it isn't read out or reached with the keyboard either.
 */
export function Skeleton({ isLoaded, children, className, classNames, neutral = false, ...props }: Props) {
	const { base, content } = placeholder({ neutral });
	return (
		<div
			inert={!isLoaded}
			data-loaded={isLoaded || undefined}
			className={base({ className })}
			{...props}
		>
			<div className={content({ className: classNames?.content })}>{children}</div>
		</div>
	);
}
