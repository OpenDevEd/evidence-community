"use client";

import { trackMousePosition } from "@/lib/prepare-control";
import { NextUIProvider } from "@nextui-org/react";
import { ThemeProvider } from "next-themes";
import { useLocale } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/routing";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
	Suspense,
} from "react";
import { useTranslations } from "next-intl";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { Toaster } from "sonner";
import { useQueryState } from "nuqs";
import { ItemsGetResponse } from "@/app/api/items/types";
import type { GapMap } from "@/lib/gapmap-links";
import {
	AnalyticsConsentProvider,
	useAnalyticsConsent,
} from "@/components/features/analytics/AnalyticsConsentProvider";
import GoogleAnalyticsManager from "@/components/features/analytics/GoogleAnalyticsManager";
import type { PublicLibraryStatus } from "@/lib/library-export-records";
import type { FilterValues } from "@/lib/filter-values";
import { toast as toastComponent } from "@/components/layout/Toast";
import { UtmAttributionProvider } from "@/components/features/UtmProvider";
import { trackPageView } from "@/lib/analytics";
import { ReaderControls, ReaderSessionProvider } from "@/components/layout/navbar/ReaderSession";
import { SuggestPapersDialog } from "@/components/features/suggest/SuggestPapers";
import type { Reader } from "@/lib/readers/identity";
import type { JoinStanding } from "@/lib/readers/join";
import { InlineChatLayoutProvider } from "@/context/InlineChatLayout";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";

type RuntimeStatus = PublicLibraryStatus;
export type CacheContextType = {
	status: RuntimeStatus;
	cache: any;
	setCache: (cache: any) => void;
	cacheItems: (pathname: string, data: ItemsGetResponse) => void;
	getCachedItems: (pathname: string) => ItemsGetResponse | undefined;
	globalExpanded: any;
	setGlobalExpanded: (globalExpanded: any) => void;
};

export const CacheContext = createContext<any>({});

export function useGapMaps(): GapMap[] {
	const { gapmaps } = useContext(CacheContext);
	return gapmaps ?? [];
}

/** The filters a library offers only when some public record has a value for them, as the layout read them. */
export function useFilterValues(): FilterValues {
	const { filterValues } = useContext(CacheContext);
	return filterValues ?? { authorCountries: true, topics: true, institutions: true };
}

function PageView() {
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const { analyticsReady, consentState } = useAnalyticsConsent();

	useEffect(() => {
		if (
			!pathname ||
			// The admin's draft preview frame is nobody's visit, and it reloads with every save.
			pathname.includes("/admin/preview/") ||
			consentState === "pending" ||
			(consentState === "granted" && !analyticsReady)
		) {
			return;
		}

		const query = searchParams.toString();
		trackPageView(query ? `${pathname}?${query}` : pathname);
	}, [analyticsReady, consentState, pathname, searchParams]);

	return null;
}

function AnalyticsVendors({
	googleAnalyticsId,
}: {
	googleAnalyticsId: string;
}) {
	return <GoogleAnalyticsManager gaId={googleAnalyticsId} />;
}

function CacheProvider({
	children,
	status,
	gapmaps,
	filterValues,
}: {
	children: ReactNode;
	status: RuntimeStatus;
	gapmaps: GapMap[];
	filterValues: FilterValues;
}) {
	const [cache, setCache] = useState({});
	const itemsCache = useRef<Record<string, ItemsGetResponse>>({});
	const cacheItems = useCallback(
		(pathname: string, data: ItemsGetResponse) => {
			itemsCache.current[pathname] = data;
		},
		[],
	);
	const getCachedItems = useCallback(
		(pathname: string) => itemsCache.current[pathname],
		[],
	);
	const [globalExpanded, setGlobalExpanded] = useState({});
	const [accordionGlobalExpanded, setAccordionGlobalExpanded] =
		useState(null);

	return (
		<CacheContext.Provider
			value={{
				cache,
				setCache,
				cacheItems,
				getCachedItems,
				globalExpanded,
				setGlobalExpanded,
				accordionGlobalExpanded,
				setAccordionGlobalExpanded,
				status,
				gapmaps,
				filterValues,
			}}
		>
			{children}
		</CacheContext.Provider>
	);
}

function ToastAdapter({ children }: { children: ReactNode }) {
	return (
		<>
			{/*
			 * A top layer to react-aria: toasts stay readable, focusable and clickable while a dialog is open, and a click on
			 * one does not close it. Before the page, so the Toaster listens before anything on the page can raise a toast as
			 * it loads (a sign-out's notice, `?error`): sonner drops a toast raised while no Toaster listens.
			 */}
			<div data-react-aria-top-layer="true">
				<Toaster />
			</div>
			{children}
		</>
	);
}

function PramNotificationProvider({ children }: { children: ReactNode }) {
	const [error, setError] = useQueryState("error");
	const [message, setMessage] = useQueryState("message");
	const t = useTranslations("ui");

	useEffect(() => {
		if (error) {
			toastComponent({
				title: t("error"),
				description: t(error),
				type: "error",
			});
			setError(null);
		}
		if (message) {
			toastComponent({
				title: t("alert"),
				description: t(message),
			});
			setMessage(null);
		}
	}, [error, message, setError, setMessage, t]);

	return <>{children}</>;
}

export default function Providers({
	children,
	status,
	filterValues,
	gapmaps,
	storedConsent,
	reader,
	readerAdmin,
	readerJoin,
}: {
	children: ReactNode;
	status: RuntimeStatus;
	/** Which filters the whole library has values for, as the server read it with the page. */
	filterValues: FilterValues;
	gapmaps: GapMap[];
	/** The reader's stored answer to the cookie question, as the server read it. */
	storedConsent: string | null;
	/** Who is signed in, as the server read it with the page. */
	reader: Reader | null;
	/** Whether they have a role in this library above viewer, as the server read it. */
	readerAdmin: boolean;
	/** Where they stand with joining its team, as the server read it. */
	readerJoin: JoinStanding;
}) {
	const router = useRouter();
	// The component library's own labels (a combobox's "Show suggestions", a field's "Clear input", "Dismiss") in the
	// site's language; "cn" is this site's name for Chinese.
	const locale = useLocale();
	const uiLocale = locale === "cn" ? "zh-CN" : locale;
	const { analytics, theme } = useLibraryConfig();
	useEffect(trackMousePosition, []);

	return (
		<ThemeProvider
			attribute={"class"}
			defaultTheme={theme.defaultMode}
			forcedTheme={theme.forcedMode ?? undefined}
			disableTransitionOnChange
		>
			<NuqsAdapter>
				<ToastAdapter>
					<ReaderSessionProvider reader={reader} admin={readerAdmin} join={readerJoin}>
						<AnalyticsConsentProvider
							storedConsentFromServer={storedConsent}
						>
							<CacheProvider status={status} gapmaps={gapmaps} filterValues={filterValues}>
								<NextUIProvider navigate={router.push} locale={uiLocale}>
									<Suspense>
										<PramNotificationProvider>
											<PageView />
										</PramNotificationProvider>
									</Suspense>
									<UtmAttributionProvider />
									<InlineChatLayoutProvider>
										{children}
									</InlineChatLayoutProvider>
									<ReaderControls><SuggestPapersDialog /></ReaderControls>
									<AnalyticsVendors
										googleAnalyticsId={
											analytics.google.measurementId ?? ""
										}
									/>
								</NextUIProvider>
							</CacheProvider>
						</AnalyticsConsentProvider>
					</ReaderSessionProvider>
				</ToastAdapter>
			</NuqsAdapter>
		</ThemeProvider>
	);
}
