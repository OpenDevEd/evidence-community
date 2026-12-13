import { spawn } from "node:child_process";

/** Run the library image's command in both real-engine verifiers. */
export function startIndexer(args: string[], env: NodeJS.ProcessEnv) {
	return spawn(process.execPath, ["--enable-source-maps", ".next/workers/runSearchIndexer.mjs", ...args], {
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});
}
