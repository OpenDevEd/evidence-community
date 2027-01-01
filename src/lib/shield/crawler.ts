// Search crawlers the gate lets through while it is on, so a long flood doesn't push the site out of search results.
// A user agent alone proves nothing, so each one is verified the way its operator documents: the visitor's address
// has a reverse DNS name in the operator's domain, and that name resolves back to the same address.
import { promises } from "node:dns";

/** User agents of the search crawlers we verify, and the domains their reverse DNS names end in. googleusercontent.com
 * is left out on purpose: any Google Cloud machine has a name there. */
const CRAWLERS: { agent: RegExp; domains: string[] }[] = [
	{ agent: /\b(Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google|AdsBot-Google)\b/i, domains: ["googlebot.com", "google.com"] },
	{ agent: /\bbingbot\b/i, domains: ["search.msn.com"] },
	{ agent: /\bApplebot\b/i, domains: ["applebot.apple.com"] },
	{ agent: /\bYandex(Bot|Images|Mobile|Accessibility)\b/i, domains: ["yandex.ru", "yandex.net", "yandex.com"] },
	{ agent: /\bBaiduspider\b/i, domains: ["baidu.com", "baidu.jp"] },
];

export type Resolver = { reverse: (ip: string) => Promise<string[]>; resolve: (name: string) => Promise<string[]> };

/** Answers within a few seconds or not at all, so a slow DNS server can't hold a request. */
const dns = new promises.Resolver({ timeout: 1_500, tries: 2 });

const system: Resolver = {
	reverse: (ip) => dns.reverse(ip),
	resolve: async (name) => [...(await dns.resolve4(name).catch((): string[] => [])), ...(await dns.resolve6(name).catch((): string[] => []))],
};

/** The domains a crawler with this user agent must come from, or null when it doesn't claim to be one. */
export function claimedCrawler(userAgent: string | null): string[] | null {
	return CRAWLERS.find((crawler) => crawler.agent.test(userAgent ?? ""))?.domains ?? null;
}

const inDomains = (name: string, domains: string[]) => domains.some((domain) => name.toLowerCase().endsWith(`.${domain}`));

async function resolvesBack(name: string, ip: string, resolver: Resolver) {
	const addresses = await resolver.resolve(name).catch((): string[] => []);
	return addresses.includes(ip);
}

/** Whether the address belongs to the operator, by forward-confirmed reverse DNS. Any lookup failure is a no. */
export async function verifyCrawler(ip: string, domains: string[], resolver: Resolver = system): Promise<boolean> {
	const names = (await resolver.reverse(ip).catch((): string[] => [])).filter((name) => inDomains(name, domains));
	for (const name of names.slice(0, 3)) if (await resolvesBack(name, ip, resolver)) return true;
	return false;
}
