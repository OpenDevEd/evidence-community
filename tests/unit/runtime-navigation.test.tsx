// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { minimalLibraryConfig } from "../fixtures/library-config";
import { libraryConfigSchema } from "@/config/library-config/schema";
import { projectPublicLibraryConfig } from "@/config/library-config/public";
import { LibraryConfigProvider } from "@/context/LibraryConfigProvider";
import { Link, useRouter } from "@/i18n/routing";
import type { PlatformLocale } from "@/i18n/runtime";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({
	useRouter: () => navigation,
	usePathname: () => "/lib",
	redirect: vi.fn(),
	permanentRedirect: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function NavigationControls() {
	const router = useRouter();
	return <>
		<Link href="/lib?author=Journal#results" prefetch={false}>Journal</Link>
		<button onClick={() => router.push("/lib?author=Journal#results")}>Filter</button>
	</>;
}

function HomeControls() {
	const router = useRouter();
	return <>
		<Link href="/">Logo</Link>
		<Link href="/?ref=menu#intro">Home</Link>
		<Link href="/about">About</Link>
		<button onClick={() => router.prefetch("/")}>Prefetch</button>
		<button onClick={() => router.push({ pathname: "/", query: { ref: "menu" } })}>Open</button>
		<button onClick={() => router.replace("/#intro", { scroll: false })}>Return</button>
	</>;
}

describe("runtime library navigation", () => {
	let container: HTMLDivElement;
	let root: Root;
	beforeEach(() => {
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});
	afterEach(async () => {
		await act(async () => root.unmount());
		container.remove();
	});

	it.each([
		{ homePage: false, base: "/fr/lib", anchor: "/fr/lib#intro" },
		{ homePage: true, base: "/fr", anchor: "/fr/#intro" },
	])("links straight to the localized start page with homePage=$homePage", async ({ homePage, base, anchor }) => {
		const config = projectPublicLibraryConfig(libraryConfigSchema.parse({
			...minimalLibraryConfig,
			features: { homePage },
			localization: { locales: ["en-GB", "fr"], defaultLocale: "en-GB" },
		}));
		await act(async () => root.render(
			<LibraryConfigProvider config={config}>
				<NextIntlClientProvider locale="fr" messages={{}} timeZone="UTC">
					<HomeControls />
				</NextIntlClientProvider>
			</LibraryConfigProvider>,
		));
		expect(Array.from(container.querySelectorAll("a"), (link) => link.getAttribute("href")))
			.toEqual([base, `${base}?ref=menu#intro`, "/fr/about"]);
		for (const button of container.querySelectorAll("button")) await act(async () => button.click());
		expect(navigation.prefetch).toHaveBeenLastCalledWith(base);
		expect(navigation.push).toHaveBeenLastCalledWith(`${base}?ref=menu`);
		expect(navigation.replace).toHaveBeenLastCalledWith(anchor, { scroll: false });
	});

	it.each<[PlatformLocale, PlatformLocale, string]>([
		["en-GB", "en-GB", "/lib?author=Journal#results"],
		["fr", "fr", "/lib?author=Journal#results"],
		["fr", "en-GB", "/en-GB/lib?author=Journal#results"],
		["en-GB", "fr", "/fr/lib?author=Journal#results"],
	])("uses canonical links and router targets with default %s and locale %s", async (defaultLocale, locale, href) => {
		const config = projectPublicLibraryConfig(libraryConfigSchema.parse({
			...minimalLibraryConfig,
			localization: { locales: ["en-GB", "fr"], defaultLocale, localePriority: [defaultLocale] },
		}));
		await act(async () => root.render(
			<LibraryConfigProvider config={config}>
				<NextIntlClientProvider locale={locale} messages={{}} timeZone="UTC">
					<NavigationControls />
				</NextIntlClientProvider>
			</LibraryConfigProvider>,
		));
		expect(container.querySelector("a")?.getAttribute("href")).toBe(href);
		await act(async () => container.querySelector("button")!.click());
		expect(navigation.push).toHaveBeenCalledWith(href);
	});
});
