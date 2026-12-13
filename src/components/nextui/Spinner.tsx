"use client";

import type { ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { extendVariants, Spinner as NextUISpinner } from "@nextui-org/react";

const StyledSpinner = extendVariants(NextUISpinner, {
	variants: {
		color: {
			neutral: {
				circle1: "border-b-black/60 dark:border-b-white/60",
				circle2: "border-b-black/60 dark:border-b-white/60",
			},
		},
	},
	defaultVariants: { color: "neutral" },
});

/** Without a written label, NextUI names a spinner "Loading" in English; a screen reader hears it in the page's language. */
export function Spinner(props: ComponentProps<typeof StyledSpinner>) {
	const t = useTranslations("ui");
	return <StyledSpinner aria-label={typeof props.label === "string" ? undefined : t("spinnerLabel")} {...props} />;
}
