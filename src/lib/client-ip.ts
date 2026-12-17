// The visitor's address. Traefik sets x-real-ip to the address that connected. On hostnames behind Cloudflare that is
// a Cloudflare edge, and the visitor is in cf-connecting-ip. A domain that doesn't go through Cloudflare can be sent
// that header by anyone, so it counts only when the connection came from Cloudflare.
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

const value = (header: (name: string) => string | null, name: string) => header(name)?.trim() || null;

/** The visitor's address from the request headers, or null when there is none. */
export function clientIp(header: (name: string) => string | null): string | null {
	const peer = value(header, "x-real-ip");
	const viaCloudflare = !!peer && fromCloudflare(peer);
	return (viaCloudflare && value(header, "cf-connecting-ip")) || peer;
}
