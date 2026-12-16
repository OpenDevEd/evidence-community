import { Montserrat, Poppins, Ubuntu } from "next/font/google";

import type { PLATFORM_FONT_CATALOG } from "@/config/library-config/catalogs";

// Next preloads every Latin file imported by the layout, even for unselected
// families. Keep weight 300 available without fetching it on every page.
const montserrat = Montserrat({ subsets: ["latin"], variable: "--font-montserrat" });
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-poppins" });
const ubuntu = Ubuntu({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-ubuntu" });

// Both classes set the same family variable. Keep their fallbacks identical.
const poppinsLight = Poppins({ weight: "300", variable: "--font-poppins", preload: false });
const ubuntuLight = Ubuntu({ weight: "300", variable: "--font-ubuntu", preload: false });

export const PLATFORM_FONTS = {
	Montserrat: montserrat.variable,
	Poppins: `${poppins.variable} ${poppinsLight.variable}`,
	Ubuntu: `${ubuntu.variable} ${ubuntuLight.variable}`,
} satisfies Record<keyof typeof PLATFORM_FONT_CATALOG, string>;
