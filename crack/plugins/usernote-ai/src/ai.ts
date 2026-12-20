// The userscript's logic without its page: its own settings, the prompts it builds, and what it
// asks of a model. Wording is upstream's (crack-usernote-ai.user.js 0.9.0). Which provider to ask,
// with which of its credentials, and each purpose's model are settings here. The credentials
// themselves and the request are the ai plugin's, shared with the other plugins.
import * as v from 'valibot';
import { type Ai, aiHelpers } from '../../ai/src/api.ts';
import type { Credential, Provider } from '../../ai/src/credentials.ts';
import type { GenerateOptions } from '../../ai/src/generate.ts';
import type { OptionGroup } from '../../lib/kit.tsx';
import { isRecord } from '../../lib/util.ts';
import { COMMON_COMPRESSION_PROMPT, CONTROLLED_COMPRESSION_PROMPT, REVIEW_PROMPT } from './prompts.texts.ts';

const LEVELS = ['low', 'medium', 'high', 'maximum'] as const;
const REASONINGS = ['low', 'medium', 'high'] as const;
export type Level = (typeof LEVELS)[number];
export type Reasoning = (typeof REASONINGS)[number];
export type Purpose = 'generate' | 'review';

/**
 * The setting that holds each purpose's model, per provider. Firebase AI Logic calls Gemini, so it
 * shares Gemini's. OpenRouter takes a curated model or any model slug, and an OpenAI-compatible
 * server a typed name.
 */
const MODEL_SETTINGS = {
  gemini: { generate: 'geminiModel', review: 'geminiReviewModel' },
  firebase: { generate: 'geminiModel', review: 'geminiReviewModel' },
  deepseek: { generate: 'deepSeekModel', review: 'deepSeekReviewModel' },
  anthropic: { generate: 'anthropicModel', review: 'anthropicReviewModel' },
  openrouter: { generate: 'openRouterModel', review: 'openRouterReviewModel' },
  openai: { generate: 'openAIModel', review: 'openAIReviewModel' },
  codex: { generate: 'codexModel', review: 'codexReviewModel' },
  antigravity: { generate: 'antigravityModel', review: 'antigravityReviewModel' },
} as const satisfies Record<Provider, Record<Purpose, string>>;

export type ModelSetting = (typeof MODEL_SETTINGS)[Provider][Purpose];

/** What a purpose asks of Gemini and DeepSeek when the user has not chosen. The other providers have one default, the ai plugin's. */
const DEFAULT_GEMINI_MODEL: Record<Purpose, string> = { generate: 'gemini-3.7-flash', review: 'gemini-3.1-pro-preview' };
const DEFAULT_DEEPSEEK_MODEL: Record<Purpose, string> = { generate: 'deepseek-v4-flash', review: 'deepseek-v4-pro' };
/** The models this feature recommends for a purpose, which their labels say. */
const RECOMMENDED: Record<Purpose, string[]> = {
  generate: ['gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'],
  review: ['gemini-3.1-pro-preview', 'gemini-2.5-pro'],
};

/** The setting that holds a purpose's model for a provider. */
export const modelSetting = (provider: Provider, purpose: Purpose): ModelSetting => MODEL_SETTINGS[provider][purpose];

/**
 * The model choices of a provider for a purpose: the list the ai plugin holds for the provider and
 * the chosen credential, with the recommended ones marked. Empty for an OpenAI-compatible server,
 * which takes a typed name.
 */
export function modelOptions(provider: Provider, purpose: Purpose, credential?: Credential | null): OptionGroup[] {
  return aiHelpers().providerModels(provider, credential).map(([heading, options]) => [heading, options.map(([label, id]) => [label + (RECOMMENDED[purpose].includes(id) ? ' (권장)' : ''), id])]);
}

export const LEVEL_LABELS: Record<Level, string> = { low: '하', medium: '중', high: '상', maximum: '최상' };
export const REASONING_LABELS: Record<Reasoning, string> = { low: '하', medium: '중', high: '상' };

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A text, or '' when it is missing or not one. */
const anyText = v.fallback(v.string(), '');
/** One of `options`, or `fallback`. */
const oneOf = <T extends string>(options: readonly T[], fallback: T) => v.fallback(v.picklist(options), fallback);
/** A trimmed text, or `fallback` when it is missing, not a text, or blank. */
const trimmed = (fallback: string) =>
  v.fallback(
    v.pipe(
      v.string(),
      v.trim(),
      v.transform((value) => value || fallback),
    ),
    fallback,
  );

/**
 * Upstream's settings (sanitizeSettings), each field its default when it is missing or invalid.
 * The model lists are the ai plugin's at the time of reading, which include the user's own models.
 */
function settingsSchema() {
  const { defaultModel, isProvider, providerModelIds } = aiHelpers();
  const gemini = [...new Set([...providerModelIds('gemini'), ...providerModelIds('firebase')])];
  const deepSeek = providerModelIds('deepseek');
  const anthropic = providerModelIds('anthropic');
  const codex = providerModelIds('codex');
  const antigravity = providerModelIds('antigravity');
  return v.pipe(
    v.fallback(v.custom<Record<string, unknown>>(isRecord), {}),
    v.object({
      provider: v.fallback(v.custom<Provider>(isProvider), 'gemini'),
      /** The ID of the ai plugin's credential to use, among the provider's. Empty or unknown: the first. */
      credential: anyText,
      compressionLevel: v.fallback(v.nullable(v.picklist(LEVELS)), null),
      /** Upstream's switch before its levels: on was the strongest level. */
      compressionEnabled: v.fallback(v.boolean(), false),
      additionalCompressionPrompt: anyText,
      /** The additional prompt's name before upstream renamed it. */
      compressionPrompt: anyText,
      geminiModel: oneOf(gemini, DEFAULT_GEMINI_MODEL.generate),
      geminiReviewModel: oneOf(gemini, DEFAULT_GEMINI_MODEL.review),
      deepSeekModel: oneOf(deepSeek, DEFAULT_DEEPSEEK_MODEL.generate),
      deepSeekReviewModel: oneOf(deepSeek, DEFAULT_DEEPSEEK_MODEL.review),
      anthropicModel: oneOf(anthropic, defaultModel('anthropic')),
      anthropicReviewModel: oneOf(anthropic, defaultModel('anthropic')),
      openRouterModel: trimmed(defaultModel('openrouter')),
      openRouterReviewModel: trimmed(defaultModel('openrouter')),
      openAIModel: trimmed(''),
      openAIReviewModel: trimmed(''),
      codexModel: oneOf(codex, defaultModel('codex')),
      codexReviewModel: oneOf(codex, defaultModel('codex')),
      antigravityModel: oneOf(antigravity, defaultModel('antigravity')),
      antigravityReviewModel: oneOf(antigravity, defaultModel('antigravity')),
      reasoningLevel: oneOf(REASONINGS, 'medium'),
      reviewReasoningLevel: oneOf(REASONINGS, 'medium'),
    }),
    v.transform(({ compressionLevel, compressionEnabled, additionalCompressionPrompt, compressionPrompt, ...settings }) => ({
      ...settings,
      compressionLevel: compressionLevel ?? (compressionEnabled ? 'maximum' : 'low'),
      additionalCompressionPrompt: additionalCompressionPrompt || compressionPrompt,
    })),
  );
}

/** The provider and which of its credentials to call with, each purpose's model per kind of provider, and how hard it thinks. */
export type Settings = v.InferOutput<ReturnType<typeof settingsSchema>>;

/** Stored settings, with upstream's defaults for what is missing or invalid. */
export const readSettings = (stored: unknown): Settings => v.parse(settingsSchema(), stored);

/** The prompt for the writing model (buildPrompt). */
export function buildPrompt(source: string, additionalPrompt: string, level: Level): string {
  const extra = additionalPrompt.trim() ? `\n\n[사용자 추가 지침]\n${additionalPrompt.trim()}` : '';
  if (level === 'maximum') {
    return `${COMMON_COMPRESSION_PROMPT}${extra}\n\n[현재 작업]\n아래 원본 프롬프트를 위 절대 규칙대로 압축하라. 분석/설명/서문 없이 최종 압축 프롬프트만 출력.\n\n[원본 프롬프트]\n${source}`;
  }
  const selectedRule = {
    low: '[선택 강도: 하]\n원문 뉘앙스·의도·세부정보를 최대한 유지하고 표현만 정리하라. 중복도 의미 차이가 있으면 보존하라.',
    medium: '[선택 강도: 중]\n모든 의미와 제한을 보존하면서 중복을 제거하고 목록형·규칙형 문장으로 압축하라.',
    high: '[선택 강도: 상]\n글자수 절약을 우선하라. 의미·제한을 보존하면서 중복을 적극 제거하고 약어·한자·기호를 효율 원칙 범위에서 적극 사용하라.',
  }[level];
  return `${CONTROLLED_COMPRESSION_PROMPT}\n\n${selectedRule}${extra}\n\n[현재 작업]\n분석/설명/서문 없이 최종 결과만 출력.\n\n[원본 프롬프트]\n${source}`;
}

/** The prompt for the review model. */
export const buildReviewPrompt = (target: string): string => `${REVIEW_PROMPT}\n\n[분석할 프롬프트]\n${target}`;

const TIMEOUT_MS = 120000;
/** Each provider as error messages name it. */
const PROVIDER_NAMES: Record<Provider, string> = { gemini: 'Gemini', firebase: 'Firebase AI Logic', deepseek: 'DeepSeek', anthropic: 'Anthropic', openrouter: 'OpenRouter', openai: 'OpenAI 호환', codex: 'ChatGPT (Codex)', antigravity: 'Google Antigravity' };

/** Gemini's options for a reasoning level, as upstream sets them (buildGenerationConfig). */
function geminiOptions(model: string, level: Reasoning): Pick<GenerateOptions, 'temperature' | 'thinkingConfig'> {
  const name = model.trim().replace(/^models\//, '');
  if (/^gemini-(?:(?:[3-9]|\d{2,})(?:\.|-)|[a-z]+$)/i.test(name)) return { thinkingConfig: { thinkingLevel: level } };
  if (/^gemini-2\.5-/i.test(name)) return { temperature: 0.2, thinkingConfig: { thinkingBudget: { low: 1024, medium: 8192, high: 24576 }[level] } };
  return { temperature: 0.2 };
}

/**
 * What a purpose asks of the provider, apart from the credential to call with: its model, and its
 * reasoning level in that provider's terms. DeepSeek thinks at "high" or "max" or not at all, so 하
 * turns its thinking off.
 */
export function requestOptions(settings: Settings, purpose: Purpose): Omit<GenerateOptions, 'credential'> {
  const { provider } = settings;
  const review = purpose === 'review';
  const level = review ? settings.reviewReasoningLevel : settings.reasoningLevel;
  const model = settings[modelSetting(provider, purpose)].trim() || (review ? settings[modelSetting(provider, 'generate')].trim() : '');
  // As upstream calls: at once, one time, and with Gemini's own content filter.
  const options = { model, timeoutMs: TIMEOUT_MS, maxRetries: 0 };
  switch (provider) {
    case 'deepseek':
      return { ...options, deepSeekThinking: level !== 'low', deepSeekReasoning: level === 'high' ? 'max' : 'high' };
    case 'anthropic':
    case 'openrouter':
    case 'openai':
    case 'codex':
    // Antigravity calls the model's tier of that name.
    case 'antigravity':
      return { ...options, openAIReasoning: level };
    case 'gemini':
    case 'firebase':
      return { ...options, ...geminiOptions(model, level) };
  }
}

/** Sends the prompt and resolves to the model's answer, or rejects with a message for the user. */
export async function generate(ai: Pick<Ai, 'credentials' | 'generate'>, prompt: string, settings: Settings, purpose: Purpose): Promise<string> {
  if (!prompt.trim()) throw new Error('AI에 보낼 내용이 비어 있음');
  const { chooseCredential, missingCredential } = aiHelpers();
  const credential = chooseCredential(ai.credentials(), settings.provider, settings.credential);
  const missing = missingCredential(credential, settings.provider);
  if (!credential || missing) throw new Error(missing);
  const result = await ai.generate(prompt, { ...requestOptions(settings, purpose), credential: credential.id });
  const answer = (result.text || '').trim();
  if (answer) return answer;
  // An HTTP error reads as upstream words it. Anything else is the requester's own account of it.
  if (result.status >= 400) throw apiError(PROVIDER_NAMES[settings.provider], result.status, readJson(result.body || ''));
  throw new Error(result.error || 'AI 응답에서 텍스트를 찾지 못함');
}

function readJson(raw: string): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

function apiError(name: string, status: number, data: unknown): Error {
  const record = isRecord(data) ? data : {};
  const error = isRecord(record.error) ? record.error : {};
  const message = text(error.message) || text(record.message) || text(record.raw) || `HTTP ${status}`;
  if (status === 401 || status === 403) return new Error(`${name} 인증 실패: ${message}`);
  if (status === 429) return new Error(`${name} 사용량/요청 한도 초과: ${message}`);
  return new Error(`${name} API 오류 (${status}): ${message}`);
}

/** Drops the code fence a model may wrap its answer in. */
export function cleanupOutput(answer: string): string {
  return answer
    .replace(/^```(?:markdown|md|text)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

/** The user note after adding the result under it or replacing it with the result. */
export function applyToNote(note: string, result: string, mode: 'append' | 'replace'): string {
  return mode === 'append' ? [note.trimEnd(), result.trim()].filter(Boolean).join('\n\n') : result.trim();
}

/** A count with thousands separators. Hermes's toLocaleString may leave them out. */
export function formatCount(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** How much shorter the result is than the source, as the stats line shows it. Empty when either is empty. */
export function ratioText(source: string, result: string): string {
  if (!source.length || !result.length) return '';
  const reduction = Math.round((1 - result.length / source.length) * 1000) / 10;
  return `→ ${formatCount(result.length)}자 (${reduction >= 0 ? '-' : '+'}${Math.abs(reduction)}%)`;
}
