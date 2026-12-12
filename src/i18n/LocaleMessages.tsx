"use client";

import dynamic from "next/dynamic";
import { NextIntlClientProvider, useLocale, type AbstractIntlMessages } from "next-intl";
import type { ReactNode } from "react";
import type { PlatformLocale } from "./runtime";

type Props = { children: ReactNode };

function withMessages({ default: messages }: { default: AbstractIntlMessages }) {
	return function Language({ children }: Props) {
		return <NextIntlClientProvider locale={useLocale()} messages={messages}>{children}</NextIntlClientProvider>;
	};
}

// Explicit imports let Next preload just this language with the page scripts.
// The browser can reuse it instead of receiving the dictionary in every page.
const languages: Record<PlatformLocale, React.ComponentType<Props>> = {
	"en-GB": dynamic<Props>(() => import("@/messages/en-GB.json").then(withMessages)),
	"en-US": dynamic<Props>(() => import("@/messages/en-US.json").then(withMessages)),
	af: dynamic<Props>(() => import("@/messages/af.json").then(withMessages)),
	ar: dynamic<Props>(() => import("@/messages/ar.json").then(withMessages)),
	cn: dynamic<Props>(() => import("@/messages/cn.json").then(withMessages)),
	de: dynamic<Props>(() => import("@/messages/de.json").then(withMessages)),
	es: dynamic<Props>(() => import("@/messages/es.json").then(withMessages)),
	fr: dynamic<Props>(() => import("@/messages/fr.json").then(withMessages)),
	hi: dynamic<Props>(() => import("@/messages/hi.json").then(withMessages)),
	pt: dynamic<Props>(() => import("@/messages/pt.json").then(withMessages)),
	sw: dynamic<Props>(() => import("@/messages/sw.json").then(withMessages)),
	zu: dynamic<Props>(() => import("@/messages/zu.json").then(withMessages)),
};

export function LocaleMessages({ children }: Props) {
	const Language = languages[useLocale() as PlatformLocale];
	return <Language>{children}</Language>;
}
