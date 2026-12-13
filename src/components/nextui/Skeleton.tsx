"use client";

import type { ComponentProps } from "react";
import { extendVariants, Skeleton as NextUISkeleton } from "@nextui-org/react";

const StyledSkeleton = extendVariants(NextUISkeleton, {
  variants: {
    color: {
      default: {
        base: "after:dark:bg-secondary-400 dark:bg-secondary-400",
      },
    },
    custom: {
      default: {
        base: "rtl:before:translate-x-0"
      }
    }
  },
  defaultVariants: {
    color: "default",
    custom: "default"
  },
});

/**
 * Until it has loaded, what a skeleton covers is drawn invisible, such as a count of zero before the real one. Inert,
 * it isn't read out or reached with the keyboard either.
 */
export function Skeleton(props: ComponentProps<typeof StyledSkeleton>) {
  return <StyledSkeleton inert={!props.isLoaded} {...props} />;
}
