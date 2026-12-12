import "server-only";

import { isLibraryFeatureEnabled } from "@/config/library-config/features";
import type { LibraryServerConfig } from "@/config/library-config/schema";
import { navbarActionSteps, navbarSettings } from "@/lib/navbar-actions";
import { computeNavbarFit, navbarFitCss } from "@/lib/navbar-fit";

/**
 * A worker's first page fetches the font and logo to measure them. A slow host
 * must not hold that page up: past this, it uses the fixed breakpoints while
 * the measurement finishes for the next page.
 */
const FIRST_MEASUREMENT_WAIT_MS = 1_500;

// The source keeps one config object until the file changes. A new config
// gets its own measurements, and failed font loads can still be retried.
type Measured = { steps: string; css: string };
const measured = new WeakMap<LibraryServerConfig, Map<string, Measured>>();

async function measure(config: LibraryServerConfig, locale: string) {
	const fit = await computeNavbarFit(config, locale, [config.identity.assets.logoLight, config.identity.assets.logoDark]);
	if (!fit) return null;
	const result = { steps: fit.steps.join(" "), css: navbarFitCss(fit, fit.steps.length) };
	const byLocale = measured.get(config) ?? new Map<string, Measured>();
	byLocale.set(locale, result);
	measured.set(config, byLocale);
	return result;
}

/**
 * Decides, in CSS, when the header shows its links and its actions inline. The
 * widths come from this library's own links and font (src/lib/navbar-fit.ts),
 * so the switch happens exactly when the row stops fitting, in every browser
 * and on the first frame. Without a measurement it falls back to the fixed
 * xl and 2xl breakpoints.
 */
export async function NavbarFitStyles({ config, locale }: { config: LibraryServerConfig; locale: string }) {
	let fit = measured.get(config)?.get(locale);
	if (!fit) {
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			fit = await Promise.race([
				measure(config, locale),
				new Promise<null>((resolve) => { timer = setTimeout(resolve, FIRST_MEASUREMENT_WAIT_MS, null); }),
			]) ?? undefined;
		} finally {
			clearTimeout(timer);
		}
	}
	if (fit) return <style data-navbar-fit={fit.steps}>{fit.css}</style>;
	const steps = navbarActionSteps(navbarSettings(config), isLibraryFeatureEnabled(config.features, "readerAccounts"));
	return <style data-navbar-fit="fallback">{navbarFitCss(null, steps.length)}</style>;
}
