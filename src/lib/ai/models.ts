import type { PLATFORM_AI_PROVIDERS } from "@/config/library-config/catalogs";

export type AIProvider = (typeof PLATFORM_AI_PROVIDERS)[number];
export type AIModelId = string;
export type AIModel = { name: string; company: string };

/** Fixed by the starter-question generation contract, not a selectable catalog. */
export const CONTRACT_STARTER_QUESTIONS_MODEL_ID = "openai/gpt-6-luna";

export const MODEL_ID_MAX_LENGTH = 128;
export const MODEL_ID_PATTERN = /^~?[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;

/** A configured model ID is already trimmed. The configuration schema also accepts padded input and trims it. */
export function isAIModelId(value: unknown): value is AIModelId {
	return typeof value === "string" && value.length <= MODEL_ID_MAX_LENGTH && MODEL_ID_PATTERN.test(value);
}

const MODEL_COMPANIES: Record<string, string> = {
	openai: "OpenAI",
	google: "Google",
	anthropic: "Anthropic",
	"x-ai": "xAI",
	mistralai: "Mistral",
	mistral: "Mistral",
	deepseek: "DeepSeek",
	"z-ai": "Z.ai",
};

export function modelPublisher(modelId: AIModelId): string {
	return modelId.replace(/^~/u, "").split("/")[0];
}

/** Catalog names are supplied by OpenScholar. Hand-written configurations can use the id. */
export function getAIModel(
	modelId: AIModelId,
	providers: readonly ConfiguredAIProvider[] = [],
): AIModel {
	for (const provider of providers) {
		const metadata = provider.modelMetadata;
		if (metadata && Object.hasOwn(metadata, modelId))
			return metadata[modelId];
	}
	const publisher = modelId.includes("/")
		? modelPublisher(modelId)
		: providers.find((provider) => provider.models.includes(modelId))?.provider ?? "";
	return {
		name: modelId,
		company: Object.hasOwn(MODEL_COMPANIES, publisher)
			? MODEL_COMPANIES[publisher]
			: publisher,
	};
}

export type ConfiguredAIProvider = {
	provider: AIProvider;
	enabled: boolean;
	models: readonly string[];
	modelMetadata?: Readonly<Record<string, AIModel>>;
	defaultModel?: string;
};

export type SelectableAIModel = {
	id: AIModelId;
	provider: AIProvider;
	name: string;
	company: string;
};

function configuredModelIds(provider: ConfiguredAIProvider) {
	return provider.models.filter(isAIModelId);
}

function enabledProviders(providers: readonly ConfiguredAIProvider[]) {
	return providers.filter(({ enabled }) => enabled);
}

/**
 * Every model this library offers in its picker, in the configured order.
 */
export function selectableAIModels(
	providers: readonly ConfiguredAIProvider[],
): SelectableAIModel[] {
	const models = new Map<AIModelId, SelectableAIModel>();

	for (const provider of enabledProviders(providers)) {
		for (const id of configuredModelIds(provider)) {
			if (models.has(id)) continue;
			const model = getAIModel(id, [provider]);
			models.set(id, {
				id,
				provider: provider.provider,
				name: model.name,
				company: model.company,
			});
		}
	}

	return [...models.values()];
}

export function defaultAIModelId(
	providers: readonly ConfiguredAIProvider[],
): AIModelId | undefined {
	const selectable = selectableAIModels(providers);
	const configuredDefault = enabledProviders(providers)
		.map(({ defaultModel }) => defaultModel)
		.find(
			(model): model is AIModelId =>
				isAIModelId(model) && selectable.some(({ id }) => id === model),
		);

	return configuredDefault ?? selectable[0]?.id;
}

/**
 * OpenRouter starter questions always use the fixed contract model. Other
 * providers fall back to their configured default model.
 */
export function starterQuestionsModelId(
	providers: readonly ConfiguredAIProvider[],
): AIModelId | undefined {
	const enabled = enabledProviders(providers);
	if (enabled.some(({ provider }) => provider === "openrouter")) {
		return CONTRACT_STARTER_QUESTIONS_MODEL_ID;
	}

	const [first] = enabled;
	if (!first) return undefined;
	return isAIModelId(first.defaultModel) ? first.defaultModel : undefined;
}

/**
 * Whether the provider drops a forced tool choice for the model whatever its
 * reasoning: Anthropic's own API does for Claude Sonnet 5.5, Opus 5.5,
 * Fable 5.1 and Mythos 5.1, and the AI SDK then fails the call when the model
 * answers without the tool.
 */
// ponytail: copies @ai-sdk/anthropic's capability table, which it doesn't export; a model it adds fails until listed here.
export const dropsForcedTool = (provider: AIProvider, modelId: AIModelId) =>
	provider === "anthropic" &&
	/claude-(sonnet-5-5|opus-5-5|fable-5-1|mythos-5-1)/u.test(modelId);
