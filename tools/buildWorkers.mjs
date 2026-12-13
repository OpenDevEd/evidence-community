import { rm } from "node:fs/promises";
import { build } from "esbuild";
import { pdfRuntimePackages } from "../src/lib/runtime-packages.mjs";

// All images using docker/entrypoint.sh can receive a seed config. Only
// the library image runs the four workers and their health checks.
const entryPoints = ["tools/activateLibraryConfig.ts"];
if (!process.argv.includes("--activation-only")) {
	entryPoints.push(
		"tools/checkPublicationWorkerHealth.ts",
		"tools/checkSearchIndexerHealth.ts",
		"tools/runPublicationWorker.ts",
		"tools/runSearchIndexer.ts",
		"tools/runSourceSync.ts",
		"tools/runSourceWriteback.ts",
		// pdf-pool resolves this beside the code that starts the thread.
		"src/lib/admin/pdf-worker.mjs",
	);
}

const outdir = ".next/workers";
// Remove hashed chunks from previous local builds.
await rm(outdir, { recursive: true, force: true });
await build({
	entryPoints,
	outdir,
	entryNames: "[name]",
	outExtension: { ".js": ".mjs" },
	bundle: true,
	splitting: true,
	platform: "node",
	target: "node22",
	format: "esm",
	conditions: ["react-server"],
	sourcemap: "linked",
	sourcesContent: false,
	external: [...pdfRuntimePackages, "@opentelemetry/api", "sharp"],
	banner: {
		js: "import { createRequire as createWorkerRequire } from 'node:module'; const require = createWorkerRequire(import.meta.url);",
	},
});
