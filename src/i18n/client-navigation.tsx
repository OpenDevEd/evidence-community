"use client";

import { useMemo, type ComponentProps } from "react";
import { createNavigation } from "next-intl/navigation";
import { libraryStartPath } from "@/config/library-config/features";
import { getRuntimeInternalHrefPath } from "@/config/library-config/links";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";
import type { PlatformLocale } from "./runtime";
import { routing } from "./routing-config";

// Keep next-intl's components stable across renders while supporting every
// runtime default locale with the same built application.
const navigationByLocale = new Map(routing.locales.map((defaultLocale) => [
	defaultLocale,
	createNavigation({ ...routing, defaultLocale, localePrefix: "as-needed" }),
]));

function navigationFor(locale: PlatformLocale) {
	return navigationByLocale.get(locale)!;
}

// Prefetch the destination directly. Following a root redirect during a
// prefetch can loop between the default locale and its unprefixed URL.
function destination<T extends { pathname?: string | null }>(href: string | T, start: string): string | T {
	if (start === "/") return href;
	if (typeof href === "string") {
		return getRuntimeInternalHrefPath(href) === "/" ? start + href.slice(1) : href;
	}
	if (href.pathname !== "/" || "host" in href || "hostname" in href || "protocol" in href) return href;
	return { ...href, pathname: start };
}

export function Link({ href, ...props }: ComponentProps<ReturnType<typeof navigationFor>["Link"]>) {
	const { localization, features } = useLibraryConfig();
	const RuntimeLink = navigationFor(localization.defaultLocale).Link;
	// Next stores prefetched pages in this tab. A new tab has its own router.
	return <RuntimeLink {...props} prefetch={props.target === "_blank" ? false : props.prefetch} href={destination(href, libraryStartPath(features))} />;
}

export function useRouter() {
	const { localization, features } = useLibraryConfig();
	const navigation = navigationFor(localization.defaultLocale);
	const router = navigation.useRouter();
	const start = libraryStartPath(features);
	return useMemo<typeof router>(() => start === "/" ? router : ({
		...router,
		push: (href, options) => router.push(destination(href, start), options),
		replace: (href, options) => router.replace(destination(href, start), options),
		prefetch: (href, options) => router.prefetch(destination(href, start), options),
	}), [router, start]);
}
