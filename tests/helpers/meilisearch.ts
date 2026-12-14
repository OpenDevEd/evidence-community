import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";
import { Meilisearch } from "meilisearch";
import { afterAll, beforeAll, expect, vi } from "vitest";

function librarySearchService() {
	const compose = resolve(import.meta.dirname, "../../docker/compose.library.yaml");
	const config = execFileSync("docker", [
		"compose", "-f", compose, "config", "--no-interpolate", "--format", "json", "meilisearch",
	], { encoding: "utf8" });
	return JSON.parse(config).services.meilisearch as { image: string; environment: Record<string, string> };
}

/** Use the supplied test service or run this library's pinned image for the file. */
export function testMeilisearch() {
	let service: { client: Meilisearch; host: string; key: string };
	let container: string | undefined;

	beforeAll(async () => {
		let host = process.env.EVIDENCE_LIBRARY_TEST_MEILI_URL;
		if (!host) {
			const { image, environment } = librarySearchService();
			// CI's rootless Docker daemons cannot see each other's port allocations.
			const probe = createServer().listen(0, "127.0.0.1");
			await once(probe, "listening");
			const { port } = probe.address() as AddressInfo;
			probe.close();
			container = execFileSync("docker", [
				"run", "--detach", "--rm", "--publish", `127.0.0.1:${port}:7700`,
				"--label", `org.opendeved.evidence-library.integration.owner-pid=${process.pid}`,
				"--env", "MEILI_NO_ANALYTICS=true",
				"--env", `MEILI_EXPERIMENTAL_LEGACY_SEARCH=${environment.MEILI_EXPERIMENTAL_LEGACY_SEARCH}`,
				image,
			], { encoding: "utf8" }).trim();
			host = `http://127.0.0.1:${port}`;
		}

		const apiKey = process.env.EVIDENCE_LIBRARY_TEST_MEILI_KEY;
		// Indexing beside the acceptance stack can exceed the client's default five seconds.
		const client = new Meilisearch({ host, apiKey, defaultWaitOptions: { timeout: 30_000 } });
		await vi.waitFor(async () => expect((await client.health()).status).toBe("available"), { timeout: 15_000 });
		service = { client, host, key: apiKey ?? "" };
	}, 120_000); // A cold CI runner pulls the image during setup.

	afterAll(() => {
		if (container) execFileSync("docker", ["stop", container]);
	});

	return () => service;
}

export async function successful(task: { waitTask: () => Promise<{ status: string }> }) {
	expect((await task.waitTask()).status).toBe("succeeded");
}
