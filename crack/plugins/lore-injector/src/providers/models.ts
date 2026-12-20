// The models and reasoning levels the settings offer for each provider, and the fix-up that keeps
// the chosen models valid when the provider changes. Each provider's models are the ai plugin's
// (ai/src/models.ts). The userscript's Vertex provider is left out; its Firebase mode is the ai
// plugin's Firebase AI Logic here.
import { aiHelpers } from '../../../ai/src/api.ts';
import type { Credential } from '../../../ai/src/credentials.ts';
import type { Option, OptionGroup } from '../../../lib/kit.tsx';
import type { Config, ThinkingFeature } from '../defaults.ts';
import {
  configuredModel,
  CUSTOM_MODEL_SETTING,
  generationFallbackModel,
  geminiBudgetSetting,
  geminiReasoningSetting,
  MODEL_SETTINGS,
  type ModelSetting,
  openAIReasoningSetting,
  providerOf,
} from './generate.ts';

export type { Option, OptionGroup };

export const CUSTOM_MODEL = '_custom';

/** The providers, by the userscript's name for each, which `autoExtApiType` holds. "key" is Gemini with an API key. */
export const API_TYPES: Option[] = [
  ['Gemini API Key', 'key'],
  ['DeepSeek', 'deepseek'],
  ['Anthropic API', 'anthropic'],
  ['OpenRouter', 'openrouter'],
  ['OpenAI 호환', 'openai'],
  ['Firebase AI Logic', 'firebase'],
  ['ChatGPT (Codex)', 'codex'],
  ['Google Antigravity', 'antigravity'],
];

export function apiTypeLabel(apiType: string): string {
  const known = API_TYPES.find(([, value]) => value === (apiType || 'key'));
  if (known) return known[0];
  return apiType === 'vertex' ? 'Vertex JSON' : apiType;
}

export const EMBEDDING_MODELS: Option[] = [
  ['gemini-embedding-001', 'gemini-embedding-001'],
  ['gemini-embedding-2', 'gemini-embedding-2'],
];

const OTHER: OptionGroup = ['기타', [['모델명 직접 입력', CUSTOM_MODEL]]];

/**
 * The models a feature's picker offers: the list the ai plugin holds for the provider and the
 * chosen credential, and a typed name. DeepSeek takes only its own models. Empty for an
 * OpenAI-compatible server, where every model is a typed name.
 */
export function modelGroups(apiType: string, credential?: Credential | null): OptionGroup[] {
  const groups = aiHelpers().providerModels(providerOf(apiType) ?? 'gemini', credential);
  return !groups.length || apiType === 'deepseek' ? groups : groups.concat([OTHER]);
}

/** The features that call a model, as [label, settings prefix], for the per-feature reasoning choice. */
export const REASONING_FEATURES: [label: string, feature: ThinkingFeature][] = [
  ['로어 추출/변환', 'autoExt'],
  ['장면 기억', 'temporalExtract'],
  ['후보 재정렬', 'rerank'],
  ['장면 판단', 'temporalRecallJudge'],
  ['응답 교정', 'refiner'],
];

/** The features with a model of their own. The others use the extraction model. */
const FEATURE_MODEL: Partial<Record<ThinkingFeature, ModelSetting>> = { rerank: 'rerankModel', temporalRecallJudge: 'temporalRecallJudgeModel', refiner: 'refinerModel' };

function featureUsesGemini25(config: Config, feature: ThinkingFeature): boolean {
  const model = configuredModel(config, FEATURE_MODEL[feature] ?? 'autoExtModel') || config.autoExtModel;
  return model.toLowerCase().includes('gemini-2.5');
}

export interface ReasoningChoice {
  options: Option[];
  value: string;
  /** Whether the thinking budget applies: a Gemini 2.5 model set to "budget". */
  budget: boolean;
  set(config: Config, value: string): void;
}

/**
 * One feature's reasoning choice for the provider in use: its options, its value, and how to store
 * one. The value is the setting requests are built from, so a feature without a setting of its own
 * shows the one it inherits.
 */
export function reasoningChoice(config: Config, feature: ThinkingFeature): ReasoningChoice {
  const apiType = config.autoExtApiType || 'key';
  // Codex and OpenRouter take a reasoning effort, as OpenAI-compatible servers do. Claude keeps
  // the same setting as its effort, and Antigravity as the model's thinking tier.
  if (apiType === 'openai' || apiType === 'openrouter' || apiType === 'codex' || apiType === 'anthropic' || apiType === 'antigravity') {
    const key = `${feature}OpenAIReasoning` as const;
    const setting = openAIReasoningSetting(config, feature);
    return {
      options:
        apiType === 'antigravity'
          ? [
              ['기본값 (모델 기본)', 'default'],
              ['Low', 'low'],
              ['Medium', 'medium'],
              ['High', 'high'],
              ['XHigh (Neon, Hydrogen)', 'xhigh'],
            ]
          : apiType === 'anthropic'
            ? [
                ['기본값 (모델 기본)', 'default'],
                ['Low', 'low'],
                ['Medium', 'medium'],
                ['High', 'high'],
                ['XHigh', 'xhigh'],
                ['Max', 'max'],
              ]
            : [
              ['기본값', 'default'],
              ['보내지 않음', 'off'],
              ['None', 'none'],
              ['Minimal', 'minimal'],
              ['Low', 'low'],
              ['Medium', 'medium'],
              ['High', 'high'],
              ['XHigh', 'xhigh'],
              ['Max', 'max'],
            ],
      // Antigravity has fewer levels than the setting has values: the level a call is made at shows.
      value: apiType === 'antigravity' ? (aiHelpers().thinkingLevel(setting) ?? 'default') : setting,
      budget: false,
      set: (target, value) => void (target[key] = value),
    };
  }
  if (apiType === 'deepseek') {
    const key = `${feature}DeepSeekReasoning` as const;
    const main = feature === 'autoExt';
    return {
      options: [
        ['기본값', 'default'],
        ['끄기', 'off'],
        ['High', 'high'],
        ['Max', 'max'],
      ],
      value: main ? (config.autoExtDeepSeekThinking ? config.autoExtDeepSeekReasoning || 'high' : 'off') : config[key] || 'default',
      budget: false,
      set(target, value) {
        if (!main) {
          target[key] = value;
          return;
        }
        target.autoExtDeepSeekThinking = value !== 'off';
        if (value === 'high' || value === 'max') target.autoExtDeepSeekReasoning = value;
      },
    };
  }
  const key = `${feature}Reasoning` as const;
  const gemini25 = featureUsesGemini25(config, feature);
  let value = geminiReasoningSetting(config, feature);
  if (!gemini25 && value === 'budget') {
    const budget = geminiBudgetSetting(config, feature);
    value = budget >= 4096 ? 'high' : budget >= 2048 ? 'medium' : budget >= 1024 ? 'low' : 'minimal';
  }
  const levels: Option[] = [
    ['최소', 'minimal'],
    ['낮음', 'low'],
    ['보통', 'medium'],
    ['높음', 'high'],
  ];
  return {
    options: gemini25 ? ([['기본값', 'default'], ['끄기(2.5)', 'off']] as Option[]).concat(levels, [['예산', 'budget']]) : ([['기본값', 'default']] as Option[]).concat(levels),
    value,
    budget: gemini25 && value === 'budget',
    set: (target, next) => void (target[key] = next),
  };
}

/** The API type whose model list a model is from, or '' for a name the user typed. Gemini's list ("key") is Firebase's too. */
function listOf(m: string): 'key' | 'deepseek' | 'anthropic' | 'openrouter' | 'openai' | 'codex' | 'antigravity' | '' {
  if (m.startsWith('antigravity-')) return 'antigravity';
  if (m.startsWith('deepseek-')) return 'deepseek';
  if (m.startsWith('claude-')) return 'anthropic';
  if (m.startsWith('gemini-')) return 'key';
  if (m.startsWith('openrouter/')) return 'openrouter';
  const { providerModelIds } = aiHelpers();
  for (const [apiType, provider] of [
    ['openrouter', 'openrouter'],
    ['codex', 'codex'],
    ['openai', 'openai'],
    ['key', 'gemini'],
    ['deepseek', 'deepseek'],
    ['anthropic', 'anthropic'],
    ['antigravity', 'antigravity'],
  ] as const) {
    if (providerModelIds(provider).includes(m)) return apiType;
  }
  return '';
}

/** Whether an API type can be asked for a model: one of its own list, or a typed name, except that DeepSeek takes only its own. */
function compatible(m: string, apiType: string): boolean {
  if (!m || m === CUSTOM_MODEL) return true;
  const provider = providerOf(apiType);
  if (provider && aiHelpers().providerModelIds(provider).includes(m)) return true;
  const list = listOf(m);
  if (apiType === 'deepseek') return list === 'deepseek';
  // An OpenAI-compatible server has no built-in list, and may well serve a model the Codex, Claude, or OpenRouter list names.
  if (apiType === 'openai') return list === '' || list === 'codex' || list === 'anthropic' || list === 'openrouter';
  return list === '' || list === (apiType === 'codex' || apiType === 'anthropic' || apiType === 'openrouter' || apiType === 'antigravity' ? apiType : 'key');
}

const RETIRED_MODELS: Partial<Record<string, string>> = {
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-3-pro-preview': 'gemini-3.1-pro-preview',
  'gemini-2.0-flash': 'gemini-3.5-flash',
  'gemini-2.0-flash-001': 'gemini-3.5-flash',
  'gemini-2.0-flash-lite': 'gemini-3.1-flash-lite',
};

/**
 * Makes each feature's model one the provider in use can serve: after the provider changes, and for
 * settings that name a model Google has retired. Changes the config in place.
 */
export function normalizeApiModelDefaults(config: Config): void {
  for (const key of MODEL_SETTINGS) config[key] = RETIRED_MODELS[config[key]] ?? config[key];
  if (config.embeddingModel === 'gemini-embedding-2-preview') config.embeddingModel = 'gemini-embedding-2';

  const apiType = config.autoExtApiType || 'key';
  const fallback = generationFallbackModel(config);
  if (!compatible(config.autoExtModel, apiType)) config.autoExtModel = fallback;

  if (apiType === 'deepseek') {
    if (!config.autoExtModel || config.autoExtModel === CUSTOM_MODEL) config.autoExtModel = fallback;
    for (const key of ['rerankModel', 'temporalRecallJudgeModel', 'refinerModel'] as const) {
      if (!config[key] || !compatible(config[key], apiType)) config[key] = fallback;
    }
    return;
  }
  if (apiType === 'openai') {
    const listed = aiHelpers().providerModelIds('openai');
    for (const key of MODEL_SETTINGS) {
      const current = config[key];
      const customKey = CUSTOM_MODEL_SETTING[key];
      if (listed.length && current && listed.includes(current)) continue;
      if (listed.length && current === CUSTOM_MODEL && config[customKey].trim()) continue;
      const preset = !current || current === CUSTOM_MODEL || current === 'gpt-4.1-mini' || !compatible(current, apiType);
      if (listed.length && preset) {
        config[key] = listed[0];
        continue;
      }
      if (!preset && !config[customKey]) config[customKey] = current;
      config[key] = CUSTOM_MODEL;
    }
    return;
  }
  const invalid = (key: ModelSetting) => {
    const model = configuredModel(config, key).trim();
    return !model || !compatible(model, apiType);
  };
  if (apiType === 'codex' || apiType === 'anthropic' || apiType === 'openrouter' || apiType === 'antigravity') {
    for (const key of MODEL_SETTINGS) if (invalid(key)) config[key] = fallback;
    return;
  }
  if (invalid('autoExtModel')) config.autoExtModel = fallback;
  if (invalid('rerankModel')) config.rerankModel = 'gemini-3-flash-preview';
  if (invalid('temporalRecallJudgeModel')) config.temporalRecallJudgeModel = 'gemini-3.1-flash-lite';
  if (invalid('refinerModel')) config.refinerModel = 'gemini-3.1-flash-lite';
}
