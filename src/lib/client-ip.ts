// The visitor's address. Traefik sets x-real-ip to the address that connected. On hostnames behind Cloudflare that is
// a Cloudflare edge, and the visitor is in cf-connecting-ip. A domain that doesn't go through Cloudflare can be sent
// that header by anyone, so it counts only when the connection came from Cloudflare.
//
// A library at an address whose DNS another host holds is reached through that host's Vercel project, which Cloudflare
// then sees as the visitor. Vercel passes the real one on in x-vercel-forwarded-for. Traefik lets only requests with
// the library's secret through there and gives them the library's public name, so the two host names differ on that
// route alone: everywhere else it sets x-forwarded-host itself, to the host that was asked for.
import { BlockList } from "node:net";

/** Cloudflare's published ranges (https://www.cloudflare.com/ips/), the same ones Traefik's ode-shield-cf-origin allows. */
const CLOUDFLARE_RANGES = [
	"173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
	"190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
	"104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
	"2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
	const [address, prefix] = range.split("/");
	cloudflare.addSubnet(address, Number(prefix), address.includes(":") ? "ipv6" : "ipv4");
}

const fromCloudflare = (peer: string) => cloudflare.check(peer, peer.includes(":") ? "ipv6" : "ipv4");

const value = (headers: Headers, name: string) => headers.get(name)?.trim().slice(0, 128) || null;

/** Whether the request came through another host's Vercel project (see above). */
function viaVercel(headers: Headers) {
	const asked = value(headers, "host");
	const named = value(headers, "x-forwarded-host");
	return !!asked && !!named && asked.toLowerCase() !== named.toLowerCase();
}

/** The visitor's address from the request headers, or null when there is none. */
export function clientIp(headers: Headers): string | null {
	const peer = value(headers, "x-real-ip");
	if (!peer || !fromCloudflare(peer)) return peer;
	return (viaVercel(headers) && value(headers, "x-vercel-forwarded-for")) || value(headers, "cf-connecting-ip") || peer;
}

/** The header Better Auth reads the visitor's address from (lib/readers/auth.ts). Only `withVisitorAddress` sets it. */
export const VISITOR_ADDRESS_HEADER = "x-visitor-address";

/** The headers with the visitor's address for Better Auth, which limits sign-ins by it, in place of any the visitor sent. */
export function withVisitorAddress(headers: Headers): Headers {
	const result = new Headers(headers);
	result.delete(VISITOR_ADDRESS_HEADER);
	const ip = clientIp(headers);
	if (ip) result.set(VISITOR_ADDRESS_HEADER, ip);
	return result;
}
