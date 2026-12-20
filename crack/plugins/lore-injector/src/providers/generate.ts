// The lore injector's model calls: the generation options its settings call for, and the cost of
// each call. The provider, which of its credentials to use, and each feature's model are the
// injector's own settings. The credentials themselves are the ai plugin's, and so is the requester
// the calls go through. That requester sends every call at once, so the injector's calls wait for
// each other here, as the userscript's do (callGeminiApi).
import { type Ai, aiHelpers } from '../../../ai/src/api.ts';
import type { Credential, Provider } from '../../../ai/src/credentials.ts';
import type { GenerateOptions, ThinkingConfig, Usage } from '../../../ai/src/generate.ts';
import type { Config, ThinkingFeature } from '../defaults.ts';
import { serial } from '../util.ts';
import { sleep } from '../../../lib/util.ts';
import type { CallCost } from '../types.ts';
import type { CostContext, CostLog } from './cost.ts';

export type { ThinkingConfig };

/** The ai plugin's options, with the provider and credential as the injector's settings name them, and where the cost goes. */
export interface GenerationOpts extends Omit<GenerateOptions, 'credential' | 'unfiltered' | 'scope'> {
  /** The provider, as the userscript names it: "key", the default, is Gemini. */
  apiType?: string;
  /** The ID of the provider's credential to call with. The provider's first is used when it has none with this ID. */
  credential?: string;
  deepSeekPromptOverridesEnabled?: boolean;
  costContext?: CostContext | null;
  /** Run now instead of after the calls already waiting, for a call a send is waiting on. */
  skipGenerationQueue?: boolean;
}

export interface GenerationResult {
  text: string | null;
  status: number;
  error: string | null;
  retries: number;
  cost?: CallCost | null;
  finishReason?: string;
}

export type Generate = (prompt: string, opts?: GenerationOpts) => Promise<GenerationResult>;

const PROVIDER_OF: Partial<Record<string, Provider>> = { key: 'gemini', deepseek: 'deepseek', anthropic: 'anthropic', openrouter: 'openrouter', openai: 'openai', firebase: 'firebase', codex: 'codex', antigravity: 'antigravity' };

/** The ai plugin's provider for an API type, or undefined for one this plugin cannot call, such as the userscript's Vertex mode. */
export function providerOf(apiType: string | undefined): Provider | undefined {
  return PROVIDER_OF[apiType || 'key'];
}

/** The API type that calls a provider: the inverse of providerOf. */
export function apiTypeOf(provider: Provider): string {
  return provider === 'gemini' ? 'key' : provider;
}

const UNSUPPORTED_API = '앱 버전은 Vertex 모드를 지원하지 않음. API 설정에서 Gemini API 키, DeepSeek, Anthropic API, OpenRouter, OpenAI 호환, Firebase AI Logic, ChatGPT (Codex), Google Antigravity 중 하나를 선택할 것.';

const unsent = (error: string): GenerationResult => ({ text: null, status: 0, error, retries: 0 });

/** How long after one queued call ends the next one starts, as in the userscript. */
const GENERATION_GAP_MS = 250;

/**
 * The ai plugin's requester as the injector calls it: unfiltered, and with every answer in the cost
 * log. Calls run one at a time, `gapMs` apart, except those that skip the queue.
 */
export function createGenerate(ai: Pick<Ai, 'credentials' | 'generate'>, costs: CostLog, gapMs = GENERATION_GAP_MS): Generate {
  const queue = serial();
  let lastEndedAt = 0;

  function record(usage: Usage, context: CostContext | null | undefined): CallCost | null {
    try {
      const ctx = context || { feature: 'unknown', chatKey: 'global' };
      return costs.record({ chatKey: ctx.chatKey, feature: ctx.feature, ...usage });
    } catch {
      return null;
    }
  }

  async function callNow(prompt: string, opts: GenerationOpts): Promise<GenerationResult> {
    const { apiType, credential: chosen, costContext, deepSeekPromptOverridesEnabled: _overrides, skipGenerationQueue: _skip, ...options } = opts;
    const provider = providerOf(apiType);
    // A backup from the userscript can name its Vertex mode.
    if (!provider) return unsent(UNSUPPORTED_API);
    const { chooseCredential, missingCredential } = aiHelpers();
    const credential = chooseCredential(ai.credentials(), provider, chosen);
    if (!credential) return unsent(missingCredential(credential, provider));
    const answer = await ai.generate(prompt, { ...options, credential: credential.id, unfiltered: true, scope: costContext?.chatKey });
    const logged = answer.usage.map((usage) => record(usage, costContext));
    const result: GenerationResult = { text: answer.text, status: answer.status, error: answer.error, retries: answer.retries };
    if (answer.text != null) {
      result.cost = logged[logged.length - 1];
      result.finishReason = answer.finishReason;
    }
    return result;
  }

  return (prompt, opts = {}) => {
    if (opts.skipGenerationQueue) return callNow(prompt, opts);
    return queue(async () => {
      const waitMs = lastEndedAt + gapMs - Date.now();
      if (waitMs > 0) await sleep(waitMs);
      if (opts.signal?.aborted) return unsent('aborted');
      try {
        return await callNow(prompt, opts);
      } finally {
        lastEndedAt = Date.now();
      }
    });
  };
}

// region Options from settings

/** The settings that name a feature's model, each with the setting that holds a model name the user typed. */
export const CUSTOM_MODEL_SETTING = {
  autoExtModel: 'autoExtCustomModel',
  rerankModel: 'rerankCustomModel',
  temporalRecallJudgeModel: 'temporalRecallJudgeCustomModel',
  refinerModel: 'refinerCustomModel',
} as const;
export type ModelSetting = keyof typeof CUSTOM_MODEL_SETTING;
export const MODEL_SETTINGS: ModelSetting[] = ['autoExtModel', 'rerankModel', 'temporalRecallJudgeModel', 'refinerModel'];

/** The model a model setting stands for: the typed name when the setting says "custom". */
export function configuredModel(config: Config, key: ModelSetting): string {
  return config[key] === '_custom' ? config[CUSTOM_MODEL_SETTING[key]] : config[key];
}

/** The default model of the provider in use, as the ai plugin has it. An API type this plugin cannot call gets Gemini's. */
export function generationFallbackModel(config: Config): string {
  return aiHelpers().defaultModel(providerOf(config.autoExtApiType) ?? 'gemini');
}

/** The settings prefix that holds a feature's reasoning options. */
function featureThinkingKey(feature: string | undefined): ThinkingFeature {
  if (feature === 'batchExtract' || feature === 'batchExtractRetry') return 'batchExt';
  if (feature === 'temporalExtract') return 'temporalExtract';
  if (feature === 'urlImport' || feature === 'textImport' || feature === 'import') return 'import';
  if (feature === 'merge') return 'merge';
  if (feature === 'rerank') return 'rerank';
  if (feature === 'judge') return 'temporalRecallJudge';
  if (feature === 'refine') return 'refiner';
  return 'autoExt';
}

export function geminiThinkingConfigForModel(model: string, mode: string, budget: number): ThinkingConfig {
  const m = model.toLowerCase();
  const raw = (mode || 'default').toLowerCase();
  if (!raw || raw === 'default') return {};
  const isGemini3 = /^gemini-(([3-9]|\d{2,})(\.|-)|[a-z]+$)/.test(m);
  const isGemini25 = m.includes('gemini-2.5');
  const isThinking20 = m.includes('gemini-2.0-flash-thinking');
  if (isGemini3 || isThinking20) {
    if (raw === 'budget') {
      const b = Math.max(0, budget);
      return { thinkingLevel: b >= 4096 ? 'high' : b >= 2048 ? 'medium' : b >= 1024 ? 'low' : 'minimal' };
    }
    if (raw === 'off') return { thinkingLevel: 'minimal' };
    return ['minimal', 'low', 'medium', 'high'].includes(raw) ? { thinkingLevel: raw } : {};
  }
  if (isGemini25) {
    if (raw === 'off') return m.includes('pro') ? {} : { thinkingBudget: 0 };
    if (raw === 'budget') return { thinkingBudget: Math.max(-1, budget) };
    const budgets = new Map([
      ['minimal', 512],
      ['low', 1024],
      ['medium', 2048],
      ['high', 4096],
    ]);
    const thinkingBudget = budgets.get(raw);
    if (thinkingBudget !== undefined) return { thinkingBudget };
  }
  return {};
}

/**
 * A feature's reasoning setting for an OpenAI-compatible API. A feature without one of its own
 * uses the extraction's. The settings screen shows this value, and requests are built from it.
 */
export function openAIReasoningSetting(config: Config, feature: ThinkingFeature): string {
  return (config[`${feature}OpenAIReasoning`] || config.autoExtOpenAIReasoning).trim() || 'off';
}

/** A feature's reasoning setting for Gemini, with the same fallback to the extraction's. */
export function geminiReasoningSetting(config: Config, feature: ThinkingFeature): string {
  return config[`${feature}Reasoning`] || config.autoExtReasoning || 'default';
}

/** A feature's thinking budget for Gemini 2.5, with the same fallback. */
export function geminiBudgetSetting(config: Config, feature: ThinkingFeature): number {
  return config[`${feature}Budget`] || config.autoExtBudget || 2048;
}

function openAIReasoningForFeature(config: Config, feature: string | undefined): string {
  const selected = openAIReasoningSetting(config, featureThinkingKey(feature));
  if (selected === 'default' || selected === 'budget' || selected === 'off') return 'off';
  return selected;
}

function deepSeekReasoningForFeature(config: Config, feature: string | undefined): { thinking: boolean; reasoning: string } {
  const key = featureThinkingKey(feature);
  const globalThinking = config.autoExtDeepSeekThinking;
  const globalReasoning = config.autoExtDeepSeekReasoning || 'high';
  const selected = (key === 'autoExt' ? (globalThinking ? globalReasoning : 'off') : (config[`${key}DeepSeekReasoning`] || 'default').trim()) || 'default';
  if (selected === 'off') return { thinking: false, reasoning: globalReasoning };
  if (['high', 'max'].includes(selected)) return { thinking: true, reasoning: selected };
  return { thinking: globalThinking, reasoning: globalReasoning };
}

/** The generation options the settings call for, for one feature. */
export function buildGenerationOpts(config: Config, overrides: GenerationOpts = {}, costContext: CostContext | null = null): GenerationOpts {
  const feature = costContext?.feature;
  const deepSeek = deepSeekReasoningForFeature(config, feature);
  const opts: GenerationOpts = {
    apiType: config.autoExtApiType || 'key',
    credential: config.autoExtCredential,
    deepSeekThinking: deepSeek.thinking,
    deepSeekReasoning: deepSeek.reasoning,
    deepSeekJsonSystemPrompt: config.deepSeekJsonSystemPrompt || '',
    deepSeekPromptOverridesEnabled: config.deepSeekPromptOverridesEnabled,
    openAIReasoning: openAIReasoningForFeature(config, feature),
    model: configuredModel(config, 'autoExtModel') || generationFallbackModel(config),
    maxRetries: config.autoExtMaxRetries || 1,
    responseMimeType: 'application/json',
    costContext,
    ...overrides,
  };
  // Gemini's thinking options, for Gemini through either API and for an API type this plugin cannot call.
  if (!['deepseek', 'anthropic', 'openrouter', 'openai', 'codex', 'antigravity'].includes(opts.apiType || 'key')) {
    const key = featureThinkingKey(feature);
    const model = opts.model || '';
    const thinkingConfig = { ...opts.thinkingConfig, ...geminiThinkingConfigForModel(model, geminiReasoningSetting(config, key), geminiBudgetSetting(config, key)) };
    if (model.includes('pro') && thinkingConfig.thinkingLevel === 'minimal') thinkingConfig.thinkingLevel = 'low';
    if (Object.keys(thinkingConfig).length) opts.thinkingConfig = thinkingConfig;
    else delete opts.thinkingConfig;
  }
  return opts;
}

/**
 * Why the API the settings choose cannot be called with the ai plugin's credentials, or '' when it
 * can. Embeddings are Gemini's whichever provider generates, so they need a Gemini credential.
 */
export function apiMissingReason(config: Config, credentials: readonly Credential[], purpose: 'generate' | 'embed' = 'generate'): string {
  const { chooseCredential, missingCredential } = aiHelpers();
  if (purpose === 'embed') return missingCredential(chooseCredential(credentials, 'gemini', config.embeddingCredential), 'gemini');
  const provider = providerOf(config.autoExtApiType);
  if (!provider) return UNSUPPORTED_API;
  const missing = missingCredential(chooseCredential(credentials, provider, config.autoExtCredential), provider);
  if (missing) return missing;
  return provider === 'openai' && !configuredModel(config, 'autoExtModel') ? 'OpenAI 호환 모델명 필요.' : '';
}

/** The model a feature uses: its own setting, else the extraction model, else the provider's default. */
export function featureModel(config: Config, key: ModelSetting, fallback: string): string {
  return configuredModel(config, key) || configuredModel(config, 'autoExtModel') || generationFallbackModel(config) || fallback;
}
