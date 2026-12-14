import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { LIBRARY_COMPOSE_SERVICES } from "../src/lib/deployment/library-compose-contract";
import { acceptanceEnvironment } from "./acceptance-environment";

type ComposeService = {
	command?: string[];
	configs?: Array<{ source: string; target: string }>;
	depends_on?: Record<string, { condition?: string }>;
	entrypoint?: string[] | null;
	environment?: Record<string, string>;
	expose?: string[];
	healthcheck?: { start_period?: string; test?: string[] };
	image?: string;
	labels?: Record<string, string>;
	networks?: Record<string, { aliases?: string[] }>;
	ports?: unknown[];
	user?: string;
	volumes?: Array<{ source: string; target: string }>;
};

type ComposeModel = {
	configs?: Record<string, { content?: string }>;
	services?: Record<string, ComposeService>;
	networks?: Record<string, { external?: boolean; name?: string }>;
	volumes?: Record<string, unknown>;
};

type LibraryConfig = {
	services: {
		redis: { url: string };
		search: { engine: string; meilisearch?: { host: string; key: string; index: string } };
	};
};

const runtimeImage =
	"ghcr.io/opendeved/evidence-library-runtime@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const sourceCommit = "a".repeat(40);

function requireCondition(
	condition: unknown,
	message: string,
): asserts condition {
	if (!condition) throw new Error(message);
}

function loadLibraryConfig(root: string): LibraryConfig {
	const libraryConfigJson = readFileSync(
		resolve(root, "config/library.example.json"),
		"utf8",
	);
	const libraryConfig = JSON.parse(libraryConfigJson) as LibraryConfig;
	// The library's own Meilisearch, which the Compose file runs beside it.
	libraryConfig.services.search = {
		engine: "meilisearch",
		meilisearch: { host: "http://meilisearch:7700", key: "example-meilisearch-key", index: "example_library" },
	};
	return libraryConfig;
}

function renderComposeFile(
	root: string,
	file: string,
	environment: Record<string, string>,
) {
	return JSON.parse(
		execFileSync(
			"docker",
			[
				"compose",
				"--project-directory",
				root,
				"-f",
				resolve(root, file),
				"config",
				"--format",
				"json",
			],
			{
				encoding: "utf8",
				env: { ...process.env, ...environment },
			},
		),
	) as ComposeModel;
}

function renderLibraryCompose(root: string, libraryConfig: LibraryConfig) {
	return renderComposeFile(root, "docker/compose.library.yaml", {
		LIBRARY_CONFIG_JSON: JSON.stringify(libraryConfig),
		MEILISEARCH_MASTER_KEY: libraryConfig.services.search.meilisearch!.key,
		RUNTIME_IMAGE: runtimeImage,
		SOURCE_COMMIT: sourceCommit,
	});
}

function requireComposeService(
	model: ComposeModel,
	name: string,
	message: string,
) {
	const service = model.services?.[name];
	requireCondition(service, message);
	return service;
}

function requireProxyPermissions(environment: Record<string, string>) {
	const permissions = {
		CONTAINERS: "Runtime verifier must be able to read containers",
		IMAGES: "Runtime verifier must be able to read image digests",
		NETWORKS:
			"Runtime verifier must be able to connect continuity guard networks",
		POST: "Runtime verifier must be able to create and remove continuity guards",
	};
	for (const [permission, message] of Object.entries(permissions)) {
		requireCondition(environment[permission] === "1", message);
	}
}

function requireVerifierMounts(verifier: ComposeService) {
	for (const target of [
		"/data/evidence-library-runtime-guards",
		"/runtime/traefik-dynamic",
	]) {
		requireCondition(
			verifier.volumes?.some((volume) => volume.target === target),
			`Runtime verifier mount is missing: ${target}`,
		);
	}
}

function requireVerifierDockerAccess(model: ComposeModel) {
	const verifier = requireComposeService(
		model,
		"runtime-verifier",
		"Runtime verifier is missing",
	);
	const proxy = requireComposeService(
		model,
		"docker-socket-proxy",
		"Runtime verifier socket proxy is missing",
	);
	const environment = proxy.environment;
	requireCondition(environment, "Runtime verifier socket proxy is missing");
	requireProxyPermissions(environment);
	requireCondition(
		verifier.expose?.includes("3001"),
		"Runtime verifier maintenance port is missing",
	);
	requireVerifierMounts(verifier);
	requireCondition(
		verifier.user === "0:0" && verifier.entrypoint === null,
		"Runtime verifier must retain host write access",
	);
}

/** Coolify saves `${NAME:-}` as a null value, and Openscholar then refuses all of the application's variables. */
function requireNoEmptyDefaults(root: string) {
	const compose = readFileSync(resolve(root, "docker/compose.library.yaml"), "utf8");
	const emptyDefaults = compose.match(/\$\{\w+:-\}/gu);
	requireCondition(!emptyDefaults, `Compose variables have an empty default: ${emptyDefaults?.join(", ")}`);
}

function requireWorkerFiles(root: string) {
	const commands = ["docker/entrypoint.sh", "docker/compose.library.yaml", "tests/acceptance/compose.yaml"]
		.map((file) => readFileSync(resolve(root, file), "utf8"))
		.join("\n");
	const files = new Set(commands.match(/\.next\/workers\/[\w-]+\.mjs/gu));
	files.add(".next/workers/pdf-worker.mjs");
	for (const file of files) {
		requireCondition(existsSync(resolve(root, file)), `Worker build is missing ${file}`);
	}
}

function requireExpectedServices(model: ComposeModel) {
	const services = model.services ?? {};
	const serviceNames = Object.keys(services).sort();
	requireCondition(
		JSON.stringify(serviceNames) ===
			JSON.stringify([...LIBRARY_COMPOSE_SERVICES].sort()),
		`Unexpected services: ${serviceNames.join(", ")}`,
	);
	return { serviceNames, services };
}

function requireLegacySearch(service: ComposeService, name: string) {
	requireCondition(
		service.environment?.MEILI_EXPERIMENTAL_LEGACY_SEARCH === "true",
		`${name} needs Meilisearch's legacy search path for deep pagination`,
	);
}

function requireSearchTestImages(root: string, image: string) {
	const acceptance = renderComposeFile(root, "tests/acceptance/compose.yaml", acceptanceEnvironment(root, false));
	const embedder = renderComposeFile(root, "tests/embedder/compose.yaml", {});
	for (const [model, name] of [
		[acceptance, "amber-meilisearch"],
		[acceptance, "indigo-meilisearch"],
		[embedder, "meilisearch"],
	] as const) {
		const service = requireComposeService(model, name, `Missing test service ${name}`);
		requireCondition(service.image === image, `${name} must test the runtime image ${image}`);
		requireLegacySearch(service, name);
	}
}

function requireMeilisearchRuntime(
	root: string,
	services: Record<string, ComposeService>,
	libraryConfig: LibraryConfig,
) {
	const meilisearch = services.meilisearch;
	requireCondition(meilisearch, "Private Meilisearch service is missing");
	const { image, environment } = meilisearch;
	requireCondition(environment, "Private Meilisearch has no environment");
	requireCondition(
		image && /^getmeili\/meilisearch:v\d+\.\d+\.\d+$/u.test(image),
		"Pin Meilisearch to the exact release tested with this runtime",
	);
	requireSearchTestImages(root, image);
	requireCondition(
		environment.MEILI_UPGRADE_DB === "true",
		"Meilisearch must upgrade the existing index on startup",
	);
	requireLegacySearch(meilisearch, "The library");
	requireCondition(
		environment.MEILI_ENV === "production",
		"Meilisearch must run in production mode",
	);
	requireCondition(
		environment.MEILI_NO_ANALYTICS === "true",
		"Meilisearch analytics must be disabled",
	);
	requireCondition(
		environment.MEILI_MASTER_KEY ===
			libraryConfig.services.search.meilisearch!.key,
		"Runtime search key and private Meilisearch key must match",
	);
}

function requireMeilisearchPorts(services: Record<string, ComposeService>) {
	const meilisearch = services.meilisearch;
	requireCondition(meilisearch, "Private Meilisearch service is missing");
	requireCondition(
		!meilisearch.ports?.length,
		"Meilisearch must not publish a port",
	);
	requireCondition(
		!meilisearch.expose?.length,
		"Meilisearch must not expose a port",
	);
}

function requireMeilisearchNetwork(services: Record<string, ComposeService>) {
	const meilisearch = services.meilisearch;
	requireCondition(meilisearch, "Private Meilisearch service is missing");
	requireCondition(
		JSON.stringify(Object.keys(meilisearch.networks ?? {}).sort()) ===
			JSON.stringify(["private"]),
		"Meilisearch must join only the private application network",
	);
}

function requireMeilisearchStorage(services: Record<string, ComposeService>) {
	const meilisearch = services.meilisearch;
	requireCondition(meilisearch, "Private Meilisearch service is missing");
	requireCondition(
		meilisearch.volumes?.some(
			(volume) =>
				volume.source === "meilisearch-data" &&
				volume.target === "/meili_data",
		),
		"Meilisearch must use its named data volume",
	);
	requireCondition(
		meilisearch.healthcheck?.test?.includes("http://127.0.0.1:7700/health"),
		"Meilisearch health check is missing",
	);
}

function requireRedisImageAndPrivacy(redis: ComposeService) {
	requireCondition(
		redis.image === "redis:7.2-alpine",
		"Redis image must be pinned to 7.2 Alpine",
	);
	const ports = redis.ports ?? [];
	const exposedPorts = redis.expose ?? [];
	requireCondition(
		ports.length === 0 && exposedPorts.length === 0,
		"Redis must not publish or expose a port",
	);
}

function requireRedisMemoryLimit(redis: ComposeService) {
	const command = redis.command ?? [];
	const requiredMemoryArguments = [
		"--maxmemory",
		"128mb",
		"--maxmemory-policy",
		"noeviction",
	];
	requireCondition(
		requiredMemoryArguments.every((argument) => command.includes(argument)),
		"Redis must fail closed at its 128 MB memory ceiling",
	);
}

function requireRedisNetworkAndHealth(redis: ComposeService) {
	requireCondition(
		JSON.stringify(Object.keys(redis.networks ?? {}).sort()) ===
			JSON.stringify(["private"]),
		"Redis must join only the private application network",
	);
	requireCondition(
		redis.healthcheck?.test?.includes("redis-cli"),
		"Redis health check is missing",
	);
}

function requireRedisRuntime(
	services: Record<string, ComposeService>,
	libraryConfig: LibraryConfig,
) {
	const redis = services.redis;
	requireCondition(redis, "Private Redis service is missing");
	requireRedisImageAndPrivacy(redis);
	requireRedisMemoryLimit(redis);
	requireRedisNetworkAndHealth(redis);
	requireCondition(
		redis.networks?.private?.aliases?.includes(new URL(libraryConfig.services.redis.url).hostname),
		"Runtime Redis URL must use an explicit private-network alias",
	);
}

function requireSearchIndexer(services: Record<string, ComposeService>) {
	const searchIndexer = services["search-indexer"];
	requireCondition(searchIndexer, "Search indexer is missing");
	requireCondition(
		searchIndexer.depends_on?.meilisearch?.condition === "service_healthy",
		"Search indexer must wait for private Meilisearch",
	);
	requireCondition(
		searchIndexer.command?.at(-1) ===
			"npm run db:migrate && exec node --enable-source-maps .next/workers/runSearchIndexer.mjs --watch",
		"Search indexer must use the durable bootstrap before watching",
	);
	requireCondition(
		searchIndexer.healthcheck?.test?.join(" ") ===
			"CMD env NODE_COMPILE_CACHE=/var/cache/community-health node .next/workers/checkSearchIndexerHealth.mjs",
		"Search indexer must run the compiled health check",
	);
	requireCondition(
		searchIndexer.healthcheck?.start_period === "1h0m0s",
		"Search indexer needs a one-hour first-rebuild health window",
	);
}

function requireRuntimeConfig(name: string, service: ComposeService) {
	requireCondition(
		service.environment?.LIBRARY_CONFIG_PATH ===
			"/runtime/config/library.json",
		`${name} must use the shared runtime configuration`,
	);
	requireCondition(
		service.environment?.LIBRARY_CONFIG_SEED_PATH ===
			"/runtime/config-seed/library.json",
		`${name} must use the image configuration seed`,
	);
	requireCondition(
		service.configs?.some(
			(config) =>
				config.source === "library-config" &&
				config.target === "/runtime/config-seed/library.json",
		),
		`${name} must mount the runtime configuration seed`,
	);
	requireCondition(
		service.volumes?.some(
			(volume) =>
				volume.source === "library-config-data" &&
				volume.target === "/runtime/config",
		),
		`${name} must mount the writable runtime configuration`,
	);
}

/** The runtime containers that search, and so join the host's shared Elasticsearch network too. */
const SEARCHING_SERVICES = new Set(["web", "search-indexer"]);

function expectedRuntimeNetworks(name: string) {
	return SEARCHING_SERVICES.has(name)
		? ["coolify", "library-search", "private"]
		: ["coolify", "private"];
}

function networkNames(service: ComposeService) {
	return JSON.stringify(Object.keys(service.networks ?? {}).sort());
}

function requireRuntimeNetwork(name: string, service: ComposeService) {
	requireCondition(
		!service.ports?.length,
		`${name} must not publish a host port`,
	);
	const expected = expectedRuntimeNetworks(name);
	requireCondition(
		networkNames(service) === JSON.stringify(expected),
		`${name} must join exactly the ${expected.join(", ")} networks`,
	);
}

function requireRuntimeService(name: string, service: ComposeService) {
	requireCondition(service, `${name} service is missing`);
	requireCondition(
		service.image === runtimeImage,
		`${name} must use the requested runtime image`,
	);
	requireRuntimeConfig(name, service);
	requireRuntimeNetwork(name, service);
}

function requireRuntimeServices(services: Record<string, ComposeService>) {
	for (const [service, worker] of Object.entries({
		"source-sync": "runSourceSync",
		"source-writeback": "runSourceWriteback",
		"publication-worker": "runPublicationWorker",
	})) {
		requireCondition(
			services[service]?.command?.join(" ") ===
				`node --enable-source-maps .next/workers/${worker}.mjs --watch`,
			`${service} must run the compiled worker`,
		);
	}
	for (const name of LIBRARY_COMPOSE_SERVICES.filter(
		(name) => name !== "meilisearch" && name !== "redis",
	)) {
		requireRuntimeService(name, services[name]);
	}
}

function requireProxyLabels(labels: Record<string, string>) {
	requireCondition(
		labels["traefik.docker.network"] === "coolify",
		"The public proxy must reach web through the shared Coolify network",
	);
	// Coolify adds these middlewares to every router it creates for web, so a
	// library's platform address is challenged like its custom domains.
	requireCondition(
		labels["coolify.traefik.middlewares"] === "ode-library-shield@file",
		"Every address Coolify routes to web must pass through the library shield",
	);
}

function requirePublicationAndWeb(services: Record<string, ComposeService>) {
	const publicationWorker = services["publication-worker"];
	requireCondition(
		publicationWorker?.depends_on?.["search-indexer"]?.condition ===
			"service_healthy",
		"Publication worker must wait for the search indexer",
	);
	requireCondition(
		publicationWorker?.healthcheck?.test?.join(" ") ===
			"CMD env NODE_COMPILE_CACHE=/var/cache/community-health node .next/workers/checkPublicationWorkerHealth.mjs",
		"Publication worker health check is missing",
	);
	requireCondition(
		JSON.stringify(services.web.expose) === JSON.stringify(["3000"]),
		"Only the web service may expose port 3000",
	);
	requireProxyLabels(services.web.labels ?? {});
	requireCondition(
		services.web.depends_on?.redis?.condition === "service_healthy",
		"Web must wait for private Redis",
	);
}

function requireRenderedConfig(model: ComposeModel, expected: LibraryConfig) {
	const content = model.configs?.["library-config"]?.content;
	requireCondition(content, "Rendered runtime configuration is missing");
	const renderedConfig = JSON.parse(content) as LibraryConfig;
	requireCondition(
		renderedConfig.services.search.meilisearch?.host === "http://meilisearch:7700",
		"Rendered runtime search host must use the private Compose service",
	);
	requireCondition(
		renderedConfig.services.redis.url === expected.services.redis.url,
		"Rendered runtime Redis URL must preserve the configured private service",
	);
}

function requireNamedStorage(model: ComposeModel) {
	requireCondition(
		Boolean(model.volumes?.["library-config-data"]),
		"Named runtime configuration volume is missing",
	);
	requireCondition(
		Boolean(model.volumes?.["meilisearch-data"]),
		"Named Meilisearch volume is missing",
	);
}

function requireCoolifyNetwork(model: ComposeModel) {
	const coolify = model.networks?.coolify;
	requireCondition(coolify, "Shared Coolify network is missing");
	requireCondition(
		coolify.external === true,
		"Shared PostgreSQL network must be external",
	);
	requireCondition(
		coolify.name === "coolify",
		"Shared PostgreSQL network must use the Coolify network",
	);
}

function requireLibrarySearchNetwork(model: ComposeModel) {
	const network = model.networks?.["library-search"];
	requireCondition(network, "Shared search network is missing");
	requireCondition(network.external === true, "Shared search network must be external");
	requireCondition(network.name === "library-search", "Shared search network must be library-search");
}

function requireElasticsearchPorts(elasticsearch: ComposeService) {
	requireCondition(!elasticsearch.ports?.length, "Elasticsearch must not publish a port");
	requireCondition(!elasticsearch.expose?.length, "Elasticsearch must not expose a port");
}

function requireElasticsearchNetwork(elasticsearch: ComposeService) {
	requireCondition(networkNames(elasticsearch) === JSON.stringify(["library-search"]), "Elasticsearch must join only the shared search network");
	const network = elasticsearch.networks?.["library-search"];
	requireCondition(
		network?.aliases?.includes("evidence-library-elasticsearch"),
		"Libraries must reach Elasticsearch as evidence-library-elasticsearch",
	);
}

function requireElasticsearchLogin(elasticsearch: ComposeService) {
	const environment = elasticsearch.environment ?? {};
	requireCondition(environment["xpack.security.enabled"] === "true", "Elasticsearch must require a login");
}

function requireElasticsearchStorage(elasticsearch: ComposeService) {
	const volumes = elasticsearch.volumes ?? [];
	requireCondition(
		volumes.some((volume) => volume.source === "elasticsearch-data" && volume.target === "/usr/share/elasticsearch/data"),
		"Elasticsearch must keep its data in the named volume",
	);
	requireCondition(Boolean(elasticsearch.healthcheck?.test?.length), "Elasticsearch must have a health check");
}

/** The host's one Elasticsearch: private, secured, on the shared search network only, with a named volume. */
function requireSharedSearch(model: ComposeModel) {
	requireCondition(
		JSON.stringify(Object.keys(model.services ?? {})) === JSON.stringify(["elasticsearch"]),
		"The shared search stack must run only Elasticsearch",
	);
	const elasticsearch = requireComposeService(model, "elasticsearch", "Shared Elasticsearch service is missing");
	requireElasticsearchPorts(elasticsearch);
	requireElasticsearchNetwork(elasticsearch);
	requireElasticsearchLogin(elasticsearch);
	requireElasticsearchStorage(elasticsearch);
	const network = model.networks?.["library-search"];
	requireCondition(network?.name === "library-search", "The shared search stack must create the library-search network");
	requireCondition(!network.external, "The shared search stack must create the library-search network");
}

function main() {
	const root = resolve(import.meta.dirname, "..");
	requireNoEmptyDefaults(root);
	requireWorkerFiles(root);
	const libraryConfig = loadLibraryConfig(root);
	const model = renderLibraryCompose(root, libraryConfig);
	const { serviceNames, services } = requireExpectedServices(model);
	requireMeilisearchRuntime(root, services, libraryConfig);
	requireMeilisearchPorts(services);
	requireMeilisearchNetwork(services);
	requireMeilisearchStorage(services);
	requireRedisRuntime(services, libraryConfig);
	requireSearchIndexer(services);
	requireRuntimeServices(services);
	requirePublicationAndWeb(services);
	requireRenderedConfig(model, libraryConfig);
	requireNamedStorage(model);
	requireCoolifyNetwork(model);
	requireLibrarySearchNetwork(model);
	requireSharedSearch(
		renderComposeFile(root, "docker/compose.search.yaml", {
			ELASTICSEARCH_ADMIN_PASSWORD: "compose-check",
		}),
	);
	requireVerifierDockerAccess(
		renderComposeFile(root, "docker/compose.runtime-verifier.yaml", {
			EVIDENCE_LIBRARY_RUNTIME_VERIFIER_TOKEN: "compose-check",
		}),
	);

	console.log(
		JSON.stringify({
			meilisearch: "private",
			elasticsearch: "shared",
			services: serviceNames,
			searchHost: libraryConfig.services.search.meilisearch!.host,
		}),
	);
}

main();
