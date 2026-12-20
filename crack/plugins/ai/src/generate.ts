// Text generation with the user's own API key: Gemini, DeepSeek, Claude, OpenRouter, an OpenAI-compatible
// server, or Gemini through a Firebase AI Logic project. Request shapes, retries, and error texts follow the
// lore injector's userscript (callGeminiApi and friends), whose prompts and handling of failures
// were tuned against exactly these calls. The Firebase AI Logic request is the user note
// userscript's. A ChatGPT sign-in calls Codex's backend as the Codex CLI does, and an Antigravity
// sign-in calls Antigravity as the agy CLI does (antigravity.ts).
import { AbortError, type AbortSignalLike } from '@azure/abort-controller';
import pRetry from 'p-retry';
import { uid } from 'uid/single';
import {
  AGY_USER_AGENT,
  ANTIGRAVITY_ENDPOINTS,
  ANTIGRAVITY_MODELS,
  antigravityBody,
  fetchAntigravityModels,
  modelUnavailable,
  readAntigravityStream,
  refreshAntigravityTokens,
  wireModel,
} from './antigravity.ts';
import { type CodexTokens, refreshCodexTokens } from './codex.ts';
import { type Credential, firebaseApp, normalizeOpenAIFormat } from './credentials.ts';
import { defaultModel } from './models.ts';
import { timedOut, timeoutSignal } from '../../lib/timeout.ts';
import { errorMessage, isRecord } from '../../lib/util.ts';
import { sseData } from './util.ts';

/** Gemini's thinking options: a level for Gemini 3, a token budget for Gemini 2.5. */
export interface ThinkingConfig {
  thinkingLevel?: string;
  thinkingBudget?: number;
}

/** What one call asks for. An option for another provider than the credential's is ignored. */
export interface GenerateOptions {
  /** The ID of the stored credential to call with. Its provider is the one called. */
  credential: string;
  /** Default: the provider's fast model. An OpenAI-compatible server has no default. */
  model?: string;
  /** Gemini, also through Firebase. */
  thinkingConfig?: ThinkingConfig;
  /** Gemini, also through Firebase and Antigravity. */
  temperature?: number;
  /** Gemini, also through Firebase: asks it to block no answer for its content. */
  unfiltered?: boolean;
  deepSeekThinking?: boolean;
  deepSeekReasoning?: string;
  deepSeekJsonSystemPrompt?: string;
  /**
   * The reasoning effort for an OpenAI-compatible server, OpenRouter, or Codex. Left out of the request when
   * empty, "off", or "default". For Claude, its effort: low, medium, high, xhigh, or max, and the
   * model's own default for anything else. For Antigravity, the model's thinking level: low, medium, high, or
   * xhigh, and the model's own default for anything else.
   */
  openAIReasoning?: string;
  /** How often a failed request is sent again. Default 1. */
  maxRetries?: number;
  /** "application/json" asks for a JSON answer, in each provider's own way. */
  responseMimeType?: string;
  signal?: AbortSignalLike | null;
  /** Per request. Default 90 seconds. */
  timeoutMs?: number;
  maxOutputTokens?: number | null;
  /** What the call belongs to, such as a chat. A server that keeps sessions gets one per scope. */
  scope?: string;
}

/** The tokens one answer took. */
export interface Usage {
  model: string;
  inTok: number;
  outTok: number;
  /** Whether the provider gave no counts, so a token was taken as four characters. */
  estimated: boolean;
  cacheHitTok: number;
  cacheMissTok: number;
  /** The call's USD cost when the provider reports it directly, as OpenRouter does. */
  cost?: number;
}

export interface GenerateResult {
  /** The model's answer, or null with `error` saying why there is none. */
  text: string | null;
  /** The HTTP status of the last answer, or 0 when there was none. */
  status: number;
  error: string | null;
  /** How often the request was sent again. */
  retries: number;
  finishReason?: string;
  /** The tokens of every answer the provider gave, those without a usable text included. */
  usage: Usage[];
  /** The body of the last answer that was an HTTP error. */
  body?: string;
}

/**
 * Sends the request at once, alongside the calls still waiting for their answers: a plugin whose
 * calls should wait for each other queues them itself. Never rejects: a call that fails resolves to
 * a result without a text.
 */
export type Generate = (prompt: string, opts: GenerateOptions) => Promise<GenerateResult>;

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const SAFETY = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
];
const FIREBASE_BASE = 'https://firebasevertexai.googleapis.com/v1beta/';
const OPENAI_JSON_SYSTEM = 'Return only valid JSON. Do not output markdown fences, explanations, comments, or trailing text.';
const CODEX_URL = 'https://chatgpt.com/backend-api/codex/responses';
/** Codex's backend requires instructions. */
const CODEX_INSTRUCTIONS = 'Follow the user\'s instructions exactly and answer with only what they ask for.';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
/** Claude's effort levels. A call that names none of them gets the model's default. */
const ANTHROPIC_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Claude's answer and its thinking share max_tokens, so a call that sets no limit leaves room for both. */
const ANTHROPIC_MAX_TOKENS = 16000;
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
/** OpenRouter's normalized reasoning effort levels. A call that names none of them leaves reasoning unset. */
const OPENROUTER_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/** How long before its expiry an access token is renewed. */
export const RENEW_MARGIN_MS = 60 * 1000;

/** An answer that is no use: an HTTP error, or an OK answer without a text. */
type Refusal = Error & { status: number; body?: string };

const refusal = (message: string, status: number, body?: string): Refusal => Object.assign(new Error(message), { status, body });
const isRefusal = (error: unknown): error is Refusal => error instanceof Error && 'status' in error;

/** Whether sending again may help: any answer but one with a status in `terminal`, or the network failing. An abort never. */
function worthRetrying(error: Error, terminal: number[]): boolean {
  if (error.name === 'AbortError') return false;
  if (isRefusal(error)) return !terminal.includes(error.status);
  return /타임아웃|fetch|network|load failed/i.test(error.message);
}

// What the providers answer with, as far as this file reads it. A provider may leave any of it out.

interface ProviderUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_hit_token_count?: number;
  prompt_cache_miss_tokens?: number;
  prompt_cache_miss_token_count?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  cost?: number;
}

interface TextPart {
  type?: string;
  text?: string;
  content?: string;
  /** Gemini marks the model's thinking, which is not part of its answer. */
  thought?: boolean;
}

interface ProviderResponse {
  usage?: ProviderUsage;
  usageMetadata?: ProviderUsage;
  /** Chat completions. */
  choices?: { message?: { content?: string | (string | TextPart)[] | null; reasoning_content?: string | null; reasoning?: string | null }; finish_reason?: string }[];
  /** Responses. */
  output_text?: string;
  output?: { content?: (string | TextPart)[] }[];
  status?: string;
  incomplete_details?: { reason?: string };
  /** Anthropic messages. */
  content?: (string | TextPart)[];
  stop_reason?: string;
  /** Gemini. */
  candidates?: { content?: { parts?: TextPart[] }; finishReason?: string; finishMessage?: string }[];
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
}

/** The body of a provider's answer. The fields are taken on the provider's word. */
function parseJson(body: string): ProviderResponse {
  const parsed: unknown = JSON.parse(body);
  return isRecord(parsed) ? parsed : {};
}

function hostOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url);
  return match ? match[1].toLowerCase() : '';
}

function pathOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+([^?#]*)/i.exec(url);
  return match ? match[1] : '';
}

export function normalizeOpenAICompatUrl(baseUrl: string | undefined, format: string | undefined): string {
  let base = (baseUrl || '').trim();
  if (!base) return '';
  const normalized = normalizeOpenAIFormat(format);
  if (normalized === 'custom') return base;
  base = base.replace(/\/+$/, '');
  const suffix = normalized === 'responses' ? '/responses' : normalized === 'anthropic_messages' ? '/messages' : '/chat/completions';
  if (base.toLowerCase().endsWith(suffix)) return base;
  const path = pathOf(base);
  if ((!path || path === '/') && /(^|\.)api\.(openai|anthropic)\.com$/i.test(hostOf(base))) base += '/v1';
  return base + suffix;
}

/** One request body to try, for servers that differ in what they accept. */
interface Shape {
  /** Tells it from the request's other shapes, to remember the one a server took. */
  id: string;
  body: string;
  /** Whether it asks for JSON mode, which some servers answer with nothing, so that the next shape is worth trying. */
  json: boolean;
  /** Whether it uses something a server may reject with a 400, so that the next shape is worth trying. */
  optional: boolean;
}

/** The one shape of a request that servers all take the same way. */
const only = (body: string): Shape[] => [{ id: '', body, json: false, optional: false }];

/** Where a chat completions request states the reasoning effort: `reasoning_effort`, `reasoning.effort`, or nowhere. */
type ReasoningStyle = 'flat' | 'nested' | 'none';

interface Variant {
  withJsonMode: boolean;
  tokenField: 'max_tokens' | 'max_completion_tokens' | null;
  reasoningStyle: ReasoningStyle;
}

function variantId(variant: Variant): string {
  return [variant.withJsonMode ? 'json' : 'plain', variant.tokenField || 'no_token', variant.reasoningStyle].join('|');
}

/**
 * The request shapes to try in turn, since OpenAI-compatible servers differ in what they accept:
 * with the reasoning effort in each of `reasoningStyles`, then without it; with JSON mode, then
 * without it; and with a token limit, under its older name, then under its newer one.
 */
function buildOpenAICompatVariants(jsonMode: boolean, limited: boolean, reasoningStyles: ('flat' | 'nested')[]): Variant[] {
  const token = limited ? 'max_tokens' : null;
  const jsonModes = jsonMode ? [true, false] : [false];
  return [
    ...reasoningStyles.map((reasoningStyle): Variant => ({ withJsonMode: jsonMode, tokenField: token, reasoningStyle })),
    ...jsonModes.map((withJsonMode): Variant => ({ withJsonMode, tokenField: token, reasoningStyle: 'none' })),
    ...(limited ? jsonModes.map((withJsonMode): Variant => ({ withJsonMode, tokenField: 'max_completion_tokens', reasoningStyle: 'none' })) : []),
  ];
}

/** A request body of the Responses or the Anthropic Messages format. */
interface FormatBody {
  model: string;
  input?: string;
  store?: boolean;
  instructions?: string;
  max_output_tokens?: number;
  reasoning?: { effort: string };
  text?: { format: { type: string } };
  max_tokens?: number;
  messages?: { role: string; content: string }[];
  system?: string;
}

function buildOpenAIFormatVariants(format: string, prompt: string, opts: { jsonMode: boolean; model: string; maxOutputTokens?: number | null; reasoning: string }): FormatBody[] | null {
  if (format === 'responses') {
    const plain: FormatBody = { model: opts.model, input: prompt, store: false };
    if (opts.jsonMode) plain.instructions = OPENAI_JSON_SYSTEM;
    if (opts.maxOutputTokens != null) plain.max_output_tokens = opts.maxOutputTokens;
    const base: FormatBody = opts.reasoning && !['off', 'default', 'none'].includes(opts.reasoning) ? { ...plain, reasoning: { effort: opts.reasoning } } : plain;
    const variants: FormatBody[] = [];
    if (opts.jsonMode) variants.push({ ...base, text: { format: { type: 'json_object' } } });
    variants.push(base);
    if (base !== plain) variants.push(plain);
    return variants;
  }
  if (format === 'anthropic_messages') {
    const base: FormatBody = { model: opts.model, max_tokens: Math.max(1, opts.maxOutputTokens || 4096), messages: [{ role: 'user', content: prompt }] };
    if (opts.jsonMode) base.system = OPENAI_JSON_SYSTEM;
    return [base];
  }
  return null;
}

function openAICompatResponseText(json: ProviderResponse, format: string): string {
  if (format === 'responses') {
    if (json.output_text) return json.output_text;
    return (json.output || [])
      .flatMap((item) => item.content || [])
      .map((part) => (typeof part === 'string' ? part : part.type === 'output_text' || part.type === 'text' ? part.text || '' : ''))
      .join('');
  }
  if (format === 'anthropic_messages') {
    return (json.content || []).map((part) => (typeof part === 'string' ? part : (part.type === 'text' && part.text) || '')).join('');
  }
  const content = json.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === 'string' ? part : part.text || part.content || '')).join('');
  return content || '';
}

function openAICompatFinishReason(json: ProviderResponse, format: string): string | undefined {
  if (format === 'responses') return json.status || json.incomplete_details?.reason;
  if (format === 'anthropic_messages') return json.stop_reason;
  return json.choices?.[0]?.finish_reason;
}

/** An OK answer in an OpenAI-compatible format: its text, or the message `emptyError` gives for an answer without one. */
function readOpenAICompat(
  body: string,
  format: string,
  model: string,
  prompt: string,
  emptyError: (finishReason: string | undefined, json: ProviderResponse) => string,
): { text: string; usage: Usage; finishReason?: string } | { error: string; usage: Usage } {
  const json = parseJson(body);
  const rawText = openAICompatResponseText(json, format);
  const text = rawText.trim() ? rawText : null;
  const finishReason = openAICompatFinishReason(json, format);
  const usage = usageOf(model, json.usage, prompt, text);
  return text ? { text, usage, finishReason } : { error: emptyError(finishReason, json), usage };
}

/**
 * A Codex answer, which streams as server-sent events: the final response the completed (or
 * incomplete) event carries, or the text deltas when no event carried one, or why it failed.
 */
export function readCodexStream(body: string): { response: ProviderResponse; text: string } | { error: string } {
  let response: ProviderResponse | null = null;
  let deltas = '';
  for (const data of sseData(body)) {
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    const type = event.type;
    if (type === 'response.output_text.delta' && typeof event.delta === 'string') deltas += event.delta;
    else if ((type === 'response.completed' || type === 'response.incomplete') && isRecord(event.response)) response = event.response;
    else if (type === 'response.failed' || type === 'error') {
      const failed = isRecord(event.response) && isRecord(event.response.error) ? event.response.error : event;
      return { error: `Codex 응답 실패: ${typeof failed.message === 'string' ? failed.message : type}` };
    }
  }
  // A server that answered with plain JSON.
  if (!response && !deltas && body.trim().startsWith('{')) {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) response = parsed;
  }
  response = response || {};
  return { response, text: openAICompatResponseText(response, 'responses') || deltas };
}

function geminiResponseText(json: ProviderResponse): string | null {
  for (const candidate of json.candidates || []) {
    const text = (candidate.content?.parts || [])
      .filter((part) => !part.thought)
      .map((part) => part.text || '')
      .join('')
      .trim();
    if (text) return text;
  }
  return null;
}

function geminiEmptyResponseError(json: ProviderResponse): string {
  const feedback = json.promptFeedback || {};
  const candidate = json.candidates?.[0] || {};
  const reason = feedback.blockReason || candidate.finishReason || '';
  const detail = feedback.blockReasonMessage || candidate.finishMessage || '';
  return reason ? `AI 응답이 비어 있음: ${reason}${detail ? ` (${detail})` : ''}` : 'AI 응답이 비어 있음';
}

/** The tokens of one answer. Each provider counts under its own names. */
function usageOf(model: string, usage: ProviderUsage = {}, prompt: string, text: string | null): Usage {
  const counted =
    usage.promptTokenCount != null || usage.candidatesTokenCount != null
      ? { inTok: usage.promptTokenCount || 0, outTok: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0) }
      : usage.prompt_tokens != null || usage.completion_tokens != null
        ? { inTok: usage.prompt_tokens || 0, outTok: usage.completion_tokens || 0 }
        : usage.input_tokens != null || usage.output_tokens != null
          ? { inTok: usage.input_tokens || 0, outTok: usage.output_tokens || 0 }
          : null;
  return {
    model,
    ...(counted || { inTok: Math.ceil(prompt.length / 4), outTok: Math.ceil((text || '').length / 4) }),
    estimated: !counted,
    cacheHitTok: usage.prompt_cache_hit_tokens || usage.prompt_cache_hit_token_count || usage.prompt_tokens_details?.cached_tokens || 0,
    cacheMissTok: usage.prompt_cache_miss_tokens || usage.prompt_cache_miss_token_count || 0,
    ...(typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0 ? { cost: usage.cost } : {}),
  };
}

/** One provider's request, and how to read its answer. */
interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  /** The bodies each attempt tries in turn. The one a server answered is tried first by later calls with the same `cacheKey`. */
  shapes: Shape[];
  cacheKey?: string;
  /** The HTTP statuses that no retry can fix. */
  terminal: number[];
  /** What an OK answer holds: the text, or why there is no text, and the tokens it took either way. */
  read(body: string): { text: string; usage: Usage; finishReason?: string } | { error: string; usage: Usage };
}

/** The result of a call that was never sent. */
const unsent = (error: string): GenerateResult => ({ text: null, status: 0, error, retries: 0, usage: [] });

/** A model's name as part of a URL. A name may hold slashes, as a tuned model's does. */
function modelName(model: string): string {
  return model
    .trim()
    .replace(/^models\//, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

/**
 * The requester. `stored` gives the credential with an ID as it is when a call starts, and
 * `renewed` stores the tokens a ChatGPT or Antigravity sign-in was renewed with. `backoffMs` is the
 * wait before the first retry, which doubles with each one after it.
 */
export function createGenerate(
  fetch: typeof globalThis.fetch,
  stored: (id: string) => Credential | undefined,
  options: { renewed?: (id: string, tokens: Partial<Credential>) => void; backoffMs?: number } = {},
): Generate {
  const { renewed = () => {}, backoffMs = 1000 } = options;
  /** Per request kind, the ID of the shape a server answered last. */
  const shapeCache = new Map<string, string>();
  const openCodeSessions = new Map<string, string>();
  /** The renewal under way for a sign-in. Its refresh token is good for one renewal, so calls share it. */
  const renewing = new Map<string, Promise<Credential>>();

  /**
   * Sends a provider's request until it has an answer or sending again cannot help (worthRetrying),
   * as often as `maxRetries` allows. Each attempt tries the request's shapes in turn, going on to the
   * next when a server rejects an optional one with a 400 or answers a JSON one with nothing.
   */
  async function send(request: ProviderRequest, opts: GenerateOptions): Promise<GenerateResult> {
    const cached = request.cacheKey ? shapeCache.get(request.cacheKey) : undefined;
    const shapes = cached ? request.shapes.filter((shape) => shape.id === cached).concat(request.shapes.filter((shape) => shape.id !== cached)) : request.shapes;
    const usage: Usage[] = [];
    let retries = -1;
    const attempt = async (): Promise<GenerateResult> => {
      retries++;
      if (opts.signal?.aborted) throw new AbortError('aborted');
      for (let index = 0; ; index++) {
        const shape = shapes[index];
        const more = index < shapes.length - 1;
        const timeoutMs = opts.timeoutMs ?? 90000;
        let r: Awaited<ReturnType<typeof fetch>>;
        let body: string;
        try {
          r = await fetch(request.url, { method: 'POST', headers: request.headers, body: shape.body, signal: timeoutSignal(timeoutMs, opts.signal) });
          body = await r.text();
        } catch (error) {
          if (timedOut(error, opts.signal)) throw new Error(`타임아웃 (${Math.round(timeoutMs / 1000)}초)`);
          throw opts.signal?.aborted ? new AbortError('aborted') : error;
        }
        if (r.ok) {
          const answer = request.read(body);
          usage.push(answer.usage);
          if ('text' in answer) {
            if (request.cacheKey) shapeCache.set(request.cacheKey, shape.id);
            return { ...answer, usage, status: r.status, error: null, retries };
          }
          if (!(shape.json && more)) throw refusal(answer.error, r.status);
        } else if (!(r.status === 400 && shape.optional && more)) {
          throw refusal(`HTTP ${r.status} ${body.slice(0, 500).replace(/\n/g, ' ')}`, r.status, body);
        }
      }
    };
    try {
      return await pRetry(attempt, {
        retries: Math.max(0, Math.floor(opts.maxRetries ?? 1)),
        minTimeout: backoffMs,
        maxTimeout: 10 * backoffMs,
        randomize: true,
        shouldRetry: ({ error }) => worthRetrying(error, request.terminal),
      });
    } catch (error) {
      const refused = isRefusal(error) ? error : undefined;
      return { text: null, status: refused?.status ?? 0, error: errorMessage(error), retries, usage, body: refused?.body };
    }
  }

  async function callDeepSeek(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    const { key } = credential;
    const model = opts.model || defaultModel('deepseek');
    if (!key) return unsent('DeepSeek API 키 누락');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
    const jsonMode = !!opts.responseMimeType?.includes('json');
    const jsonSystemPrompt =
      (opts.deepSeekJsonSystemPrompt || '').trim() ||
      'You are a strict JSON API. Return only one valid json object that matches the requested shape. Do not output markdown fences, explanations, comments, or trailing text. If there is no useful result, return the empty object shape requested by the user.';
    const messages: { role: string; content: string }[] = [];
    if (jsonMode) messages.push({ role: 'system', content: jsonSystemPrompt });
    messages.push({ role: 'user', content: prompt });
    const bodyObj: Record<string, unknown> = { model, messages, stream: false };
    if (jsonMode) bodyObj.response_format = { type: 'json_object' };
    if (opts.maxOutputTokens != null) bodyObj.max_tokens = opts.maxOutputTokens;
    const thinkingOn = opts.deepSeekThinking !== false;
    bodyObj.thinking = { type: thinkingOn ? 'enabled' : 'disabled' };
    if (thinkingOn) bodyObj.reasoning_effort = opts.deepSeekReasoning === 'max' || opts.deepSeekReasoning === 'xhigh' ? 'max' : 'high';
    return send(
      {
        url: 'https://api.deepseek.com/chat/completions',
        headers,
        shapes: only(JSON.stringify(bodyObj)),
        terminal: [400, 401, 403, 404],
        read(body) {
          const json = parseJson(body);
          const choice = json.choices?.[0];
          const content = choice?.message?.content;
          const text = typeof content === 'string' ? content : null;
          const finishReason = choice?.finish_reason;
          const usage = usageOf(model, json.usage, prompt, text);
          if (text?.trim()) return { text, usage, finishReason };
          const reasoning = choice?.message?.reasoning_content || '';
          return {
            usage,
            error:
              finishReason === 'length'
                ? 'DeepSeek 응답이 max_tokens 또는 컨텍스트 제한으로 잘림'
                : `DeepSeek 최종 응답이 비어 있음${reasoning ? ' (reasoning_content만 반환됨)' : ''}${finishReason ? ` [${finishReason}]` : ''}`,
          };
        },
      },
      opts,
    );
  }

  async function callAnthropic(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    const { key } = credential;
    if (!key) return unsent('Anthropic API 키 누락');
    const model = opts.model || defaultModel('anthropic');
    // Current models think adaptively and take no thinking budget: the effort sets how much.
    const bodyObj: Record<string, unknown> = { model, max_tokens: opts.maxOutputTokens ?? ANTHROPIC_MAX_TOKENS, messages: [{ role: 'user', content: prompt }] };
    if (opts.responseMimeType?.includes('json')) bodyObj.system = OPENAI_JSON_SYSTEM;
    const effort = (opts.openAIReasoning || '').trim().toLowerCase();
    if (ANTHROPIC_EFFORTS.includes(effort)) bodyObj.output_config = { effort };
    return send(
      {
        url: ANTHROPIC_URL,
        headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        shapes: only(JSON.stringify(bodyObj)),
        terminal: [400, 401, 403, 404],
        read(body) {
          const json = parseJson(body);
          const text = openAICompatResponseText(json, 'anthropic_messages');
          const finishReason = json.stop_reason;
          const usage = usageOf(model, json.usage, prompt, text || null);
          if (text.trim()) return { text, usage, finishReason };
          return {
            usage,
            error:
              finishReason === 'max_tokens'
                ? 'Claude 응답이 max_tokens 제한으로 잘림'
                : finishReason === 'refusal'
                  ? 'Claude가 응답을 거부함'
                  : `Claude 최종 응답이 비어 있음${finishReason ? ` [${finishReason}]` : ''}`,
          };
        },
      },
      opts,
    );
  }

  async function callOpenRouter(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    const { key } = credential;
    if (!key) return unsent('OpenRouter API 키 누락');
    const model = opts.model || defaultModel('openrouter');
    const jsonMode = !!opts.responseMimeType?.includes('json');
    const messages: { role: string; content: string }[] = [];
    if (jsonMode) messages.push({ role: 'system', content: OPENAI_JSON_SYSTEM });
    messages.push({ role: 'user', content: prompt });
    const effort = (opts.openAIReasoning || '').trim().toLowerCase();
    const reasoning = OPENROUTER_EFFORTS.includes(effort) ? effort : '';

    const makeShape = (withJson: boolean, withReasoning: boolean): Shape => {
      const bodyObj: Record<string, unknown> = { model, messages, stream: false };
      if (opts.maxOutputTokens != null) bodyObj.max_tokens = opts.maxOutputTokens;
      if (withJson) bodyObj.response_format = { type: 'json_object' };
      if (withReasoning) bodyObj.reasoning = { effort: reasoning };
      return {
        id: `${withJson ? 'json' : 'plain'}|${withReasoning ? 'reasoning' : 'none'}`,
        body: JSON.stringify(bodyObj),
        json: withJson,
        optional: withJson || withReasoning,
      };
    };

    const shapes: Shape[] = [];
    if (jsonMode && reasoning) shapes.push(makeShape(true, true), makeShape(true, false), makeShape(false, true), makeShape(false, false));
    else if (jsonMode) shapes.push(makeShape(true, false), makeShape(false, false));
    else if (reasoning) shapes.push(makeShape(false, true), makeShape(false, false));
    else shapes.push(makeShape(false, false));

    return send(
      {
        url: OPENROUTER_URL,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        shapes,
        cacheKey: ['openrouter', model, jsonMode ? 'json' : 'text', opts.maxOutputTokens != null ? 'tokens' : 'no_tokens', reasoning].join('|'),
        terminal: [400, 401, 402, 403, 404, 422],
        read: (body) =>
          readOpenAICompat(body, 'chat_completions', model, prompt, (finishReason, json) => {
            const message = json.choices?.[0]?.message;
            const reasoningOnly = !!(message?.reasoning || message?.reasoning_content);
            return finishReason === 'length'
              ? 'OpenRouter 응답이 max_tokens 또는 컨텍스트 제한으로 잘림'
              : `OpenRouter 최종 응답이 비어 있음${reasoningOnly ? ' (reasoning만 반환됨)' : ''}${finishReason ? ` [${finishReason}]` : ''}`;
          }),
      },
      opts,
    );
  }

  function openAICompatHeaders(url: string, key: string, format: string, scope: string): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const host = hostOf(url);
    if (format === 'anthropic_messages' && /(^|\.)anthropic\.com$/i.test(host)) headers['x-api-key'] = key;
    else headers.Authorization = `Bearer ${key}`;
    if (format === 'anthropic_messages') headers['anthropic-version'] = '2023-06-01';
    if (/(^|\.)opencode\.ai$/i.test(host)) {
      let id = openCodeSessions.get(scope);
      if (!id) {
        id = `crack-lore-${Date.now().toString(36)}${uid(8)}`;
        openCodeSessions.set(scope, id);
      }
      headers['x-opencode-session'] = id;
      headers['User-Agent'] = 'crack-lore-injector/1.4';
    }
    return headers;
  }

  async function callOpenAICompat(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    const { key } = credential;
    const model = opts.model || '';
    const maxOutputTokens = opts.maxOutputTokens;
    const { format } = credential;
    const url = normalizeOpenAICompatUrl(credential.baseUrl, format);
    if (!url) return unsent('OpenAI 호환 URL 누락');
    if (!key) return unsent('OpenAI 호환 API 키 누락');
    if (!model) return unsent('OpenAI 호환 모델명 누락');
    const headers = openAICompatHeaders(url, key, format, opts.scope || 'global');
    const jsonMode = !!opts.responseMimeType?.includes('json');
    const messages: { role: string; content: string }[] = [];
    if (jsonMode) messages.push({ role: 'system', content: OPENAI_JSON_SYSTEM });
    messages.push({ role: 'user', content: prompt });
    const reasoning = (opts.openAIReasoning || '').trim();

    const makeBody = (variant: Variant): string => {
      const bodyObj: Record<string, unknown> = { model, messages, stream: false };
      if (maxOutputTokens != null && variant.tokenField) bodyObj[variant.tokenField] = maxOutputTokens;
      if (variant.withJsonMode && jsonMode) bodyObj.response_format = { type: 'json_object' };
      if (reasoning && variant.reasoningStyle === 'nested') bodyObj.reasoning = { effort: reasoning };
      else if (reasoning && variant.reasoningStyle === 'flat') bodyObj.reasoning_effort = reasoning;
      return JSON.stringify(bodyObj);
    };
    const rawReasoning = reasoning.toLowerCase();
    const reasons = !!rawReasoning && rawReasoning !== 'off' && rawReasoning !== 'default';
    // OpenRouter documents the nested form; most other servers take the flat one.
    const reasoningStyles: ('flat' | 'nested')[] = !reasons ? [] : /openrouter\.ai/i.test(credential.baseUrl) ? ['nested', 'flat'] : ['flat', 'nested'];
    // The request shapes to try in turn: the format's own, or for chat completions the ones servers differ on.
    const specialized = buildOpenAIFormatVariants(format, prompt, { jsonMode, model, maxOutputTokens, reasoning });
    const shapes: Shape[] = specialized
      ? specialized.map((body) => ({ id: [body.text ? 'json' : 'plain', body.reasoning ? 'reasoning' : 'no_reasoning'].join('|'), body: JSON.stringify(body), json: !!body.text, optional: !!(body.text || body.reasoning) }))
      : buildOpenAICompatVariants(jsonMode, maxOutputTokens != null, reasoningStyles).map((variant) => ({
          id: variantId(variant),
          body: makeBody(variant),
          json: variant.withJsonMode,
          optional: variant.withJsonMode || variant.tokenField === 'max_tokens' || variant.reasoningStyle !== 'none',
        }));
    const cacheKey = [format, url, model, jsonMode ? 'json' : 'text', maxOutputTokens != null ? 'tokens' : 'no_tokens', rawReasoning].join('|');

    return send(
      {
        url,
        headers,
        shapes,
        cacheKey,
        terminal: [400, 401, 403, 404],
        read: (body) =>
          readOpenAICompat(body, format, model, prompt, (finishReason) =>
            finishReason === 'length' ? 'OpenAI 호환 응답이 max_tokens 또는 컨텍스트 제한으로 잘림' : `OpenAI 호환 최종 응답이 비어 있음${finishReason ? ` [${finishReason}]` : ''}`,
          ),
      },
      opts,
    );
  }

  /** A generateContent call, which the Gemini API and Firebase AI Logic take in the same shape at different addresses. */
  function callGenerateContent(prompt: string, opts: GenerateOptions, at: { url: string; headers: Record<string, string>; model: string; firebase: boolean }): Promise<GenerateResult> {
    const thinking = opts.thinkingConfig && Object.keys(opts.thinkingConfig).length > 0 ? opts.thinkingConfig : undefined;
    const body = (thinkingConfig: ThinkingConfig | undefined) => {
      const generationConfig: { temperature?: number; thinkingConfig?: ThinkingConfig; responseMimeType?: string; maxOutputTokens?: number } = {};
      if (opts.temperature != null) generationConfig.temperature = opts.temperature;
      // Firebase AI Logic takes the level in upper case.
      if (thinkingConfig) generationConfig.thinkingConfig = at.firebase && thinkingConfig.thinkingLevel ? { ...thinkingConfig, thinkingLevel: thinkingConfig.thinkingLevel.toUpperCase() } : thinkingConfig;
      if (opts.responseMimeType) generationConfig.responseMimeType = opts.responseMimeType;
      if (opts.maxOutputTokens != null) generationConfig.maxOutputTokens = opts.maxOutputTokens;
      return JSON.stringify({ ...(opts.unfiltered ? { safetySettings: SAFETY } : {}), contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig });
    };
    // A model that does not take the "minimal" thinking level is asked with "low".
    const minimal = thinking?.thinkingLevel?.toLowerCase() === 'minimal';
    return send(
      {
        url: at.url,
        headers: at.headers,
        shapes: minimal
          ? [
              { id: 'minimal', body: body(thinking), json: false, optional: true },
              { id: 'low', body: body({ ...thinking, thinkingLevel: 'low' }), json: false, optional: false },
            ]
          : only(body(thinking)),
        cacheKey: minimal ? `${at.url}|minimal` : undefined,
        terminal: [400, 403, 404],
        read(body) {
          const json = parseJson(body);
          const text = geminiResponseText(json);
          const usage = usageOf(at.model, json.usageMetadata, prompt, text);
          return text ? { text, usage } : { error: geminiEmptyResponseError(json), usage };
        },
      },
      opts,
    );
  }

  async function callGemini(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    const model = opts.model || defaultModel('gemini');
    if (!credential.key) return unsent('API 키 누락');
    const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': credential.key };
    return callGenerateContent(prompt, opts, { url: `${GEMINI_BASE}${modelName(model)}:generateContent`, headers, model, firebase: false });
  }

  async function callFirebase(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    const model = opts.model || defaultModel('firebase');
    const app = firebaseApp(credential.firebaseConfig);
    if (!app.apiKey || !app.projectId) return unsent('Firebase 설정에서 apiKey와 projectId를 찾지 못함');
    const project = `projects/${encodeURIComponent(app.projectId)}`;
    const path =
      credential.firebaseBackend === 'vertexAI'
        ? `${project}/locations/${encodeURIComponent(credential.firebaseLocation || 'global')}/publishers/google/models/${modelName(model)}`
        : `${project}/models/${modelName(model)}`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-goog-api-key': app.apiKey, 'x-goog-api-client': 'gl-js/fire-cuai' };
    if (app.appId) headers['X-Firebase-Appid'] = app.appId;
    return callGenerateContent(prompt, opts, { url: `${FIREBASE_BASE}${path}:generateContent`, headers, model, firebase: true });
  }

  /** The sign-in with a new access token. */
  function renew(credential: Credential): Promise<Credential> {
    let pending = renewing.get(credential.id);
    if (!pending) {
      const refresh = credential.provider === 'antigravity' ? refreshAntigravityTokens(fetch, credential) : refreshCodexTokens(fetch, credential);
      pending = refresh.then((tokens) => {
        renewed(credential.id, tokens);
        // Which models the account can call changes with its plan, so each renewal asks again, without the call waiting.
        if (credential.provider === 'antigravity') {
          void fetchAntigravityModels(fetch, tokens.accessToken, credential.projectId).then((models) => {
            if (models) renewed(credential.id, { models });
          });
        }
        return { ...credential, ...tokens };
      });
      renewing.set(credential.id, pending);
      const forget = () => renewing.delete(credential.id);
      pending.then(forget, forget);
    }
    return pending;
  }

  async function callCodex(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    if (!credential.refreshToken) return unsent('ChatGPT 로그인 필요');
    const model = opts.model || defaultModel('codex');
    const jsonMode = !!opts.responseMimeType?.includes('json');
    const reasoning = (opts.openAIReasoning || '').trim().toLowerCase();
    const bodyObj: Record<string, unknown> = {
      model,
      instructions: jsonMode ? OPENAI_JSON_SYSTEM : CODEX_INSTRUCTIONS,
      input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] }],
      store: false,
      stream: true,
    };
    if (reasoning && !['off', 'default', 'none'].includes(reasoning)) bodyObj.reasoning = { effort: reasoning };
    const request = (tokens: CodexTokens): ProviderRequest => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${tokens.accessToken}`, originator: 'codex_cli_rs' };
      if (tokens.accountId) headers['ChatGPT-Account-ID'] = tokens.accountId;
      return {
        url: CODEX_URL,
        headers,
        shapes: only(JSON.stringify(bodyObj)),
        terminal: [400, 401, 403, 404],
        read(body) {
          const answer = readCodexStream(body);
          if ('error' in answer) return { error: answer.error, usage: usageOf(model, {}, prompt, null) };
          const usage = usageOf(model, answer.response.usage, prompt, answer.text);
          const finishReason = openAICompatFinishReason(answer.response, 'responses');
          return answer.text.trim() ? { text: answer.text, usage, finishReason } : { error: `Codex 최종 응답이 비어 있음${finishReason ? ` [${finishReason}]` : ''}`, usage };
        },
      };
    };
    let tokens: CodexTokens = credential;
    try {
      if (!tokens.accessToken || (tokens.expiresAt && tokens.expiresAt - Date.now() < RENEW_MARGIN_MS)) tokens = await renew(credential);
      let result = await send(request(tokens), opts);
      // An access token the server no longer takes: renewed once, and the call made again.
      if (result.status === 401) {
        tokens = await renew({ ...credential, ...tokens });
        const again = await send(request(tokens), opts);
        result = { ...again, usage: result.usage.concat(again.usage) };
      }
      return result;
    } catch (error) {
      return unsent(`ChatGPT 로그인 갱신 실패. 다시 로그인할 것: ${errorMessage(error)}`);
    }
  }

  async function callAntigravity(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    if (!credential.refreshToken) return unsent('Google 로그인 필요');
    const requested = opts.model || defaultModel('antigravity');
    const model = wireModel(requested, opts.openAIReasoning);
    // Under the catalog's name, which no price list prices: the calls count against the account's quota.
    const usageModel = `antigravity-${model}`;
    const body = antigravityBody(
      { prompt, model, projectId: credential.projectId, json: !!opts.responseMimeType?.includes('json'), maxOutputTokens: opts.maxOutputTokens, temperature: opts.temperature },
      OPENAI_JSON_SYSTEM,
    );
    const request = (endpoint: string, signedIn: Credential): ProviderRequest => ({
      url: `${endpoint}/v1internal:streamGenerateContent?alt=sse`,
      // The agy CLI's headers. React Native's fetch asks for gzip and unpacks it itself.
      headers: { 'User-Agent': AGY_USER_AGENT, Authorization: `Bearer ${signedIn.accessToken}`, 'Content-Type': 'application/json' },
      shapes: only(body),
      terminal: [400, 401, 403, 404],
      read(body) {
        const answer = readAntigravityStream(body);
        const usage = usageOf(usageModel, answer.usage, prompt, answer.text || null);
        if (answer.text.trim()) return { text: answer.text, usage, finishReason: answer.finishReason };
        const reason = answer.blocked || answer.finishReason;
        return { error: reason ? `AI 응답이 비어 있음: ${reason}` : 'AI 응답이 비어 있음', usage };
      },
    });
    let signedIn = credential;
    try {
      if (!signedIn.accessToken || (signedIn.expiresAt && signedIn.expiresAt - Date.now() < RENEW_MARGIN_MS)) signedIn = await renew(credential);
      const [daily, prod] = ANTIGRAVITY_ENDPOINTS;
      let result = await send(request(daily, signedIn), opts);
      // An access token the server no longer takes: renewed once, and the call made again.
      if (result.status === 401) {
        signedIn = await renew(signedIn);
        const again = await send(request(daily, signedIn), opts);
        result = { ...again, usage: result.usage.concat(again.usage) };
      }
      // The daily host out of capacity or down: production, once, as the agy CLI falls back.
      if (result.text == null && !opts.signal?.aborted && (result.status === 0 || result.status === 429 || result.status >= 500)) {
        const again = await send(request(prod, signedIn), opts);
        result = { ...again, usage: result.usage.concat(again.usage) };
      }
      if (modelUnavailable(result.status, result.body)) {
        const label = ANTIGRAVITY_MODELS.find(([, id]) => id === requested)?.[0] ?? requested;
        return { ...result, error: `이 Google 계정은 Antigravity에서 ${label} 모델을 쓸 수 없음. 다른 모델을 고를 것` };
      }
      return result;
    } catch (error) {
      return unsent(`Google 로그인 갱신 실패. 다시 로그인할 것: ${errorMessage(error)}`);
    }
  }

  function callNow(prompt: string, opts: GenerateOptions, credential: Credential): Promise<GenerateResult> {
    switch (credential.provider) {
      case 'antigravity':
        return callAntigravity(prompt, opts, credential);
      case 'codex':
        return callCodex(prompt, opts, credential);
      case 'deepseek':
        return callDeepSeek(prompt, opts, credential);
      case 'anthropic':
        return callAnthropic(prompt, opts, credential);
      case 'openrouter':
        return callOpenRouter(prompt, opts, credential);
      case 'openai':
        return callOpenAICompat(prompt, opts, credential);
      case 'firebase':
        return callFirebase(prompt, opts, credential);
      case 'gemini':
        return callGemini(prompt, opts, credential);
    }
  }

  return (prompt, opts) => {
    // Read when the call starts, so that it has the tokens a call before it renewed.
    const credential = stored(opts.credential);
    if (!credential) return Promise.resolve(unsent('API 연결을 찾지 못함'));
    if (opts.signal?.aborted) return Promise.resolve(unsent('aborted'));
    return callNow(prompt, opts, credential);
  };
}
