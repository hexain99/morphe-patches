// Text generation with the user's own API key or sign-in: one request to the model of a connection
// (provider.ts), with the options each provider takes, whose prompts and limits follow the lore
// injector's userscript (callGeminiApi and friends) that they were tuned against, the request
// shapes tried in turn on servers that differ in what they accept, and asking again for an answer
// without a text.
import type { AbortSignalLike } from '@azure/abort-controller';
import { uid } from 'uid/single';
import { isRecord } from '../../lib/util.ts';
import { cancelled, isError, logged, missingConnection, reasonWord, retrying } from './call.ts';
import { CODEX_INSTRUCTIONS } from './codex.ts';
import { normalizeOpenAIFormat } from './credentials.ts';
import type { Credential } from './credentials.ts';
import type { AiFeatureRef } from './features.ts';
import { defaultModel, reasoningOverride } from './models.ts';
import type { CustomModel } from './models.ts';
import { providerReasoning } from './reasoning.ts';
import type { ProviderReasoning } from './reasoning.ts';
import { createRenew } from './renew.ts';
import type { Renew } from './renew.ts';
import type { AiError, AiGeneration, AiResult } from './result.ts';
import { textOf } from './protocol.ts';
import type { Ask, AskReasoning } from './protocol.ts';
import { hostOf, providerModel } from './provider.ts';

/** What one call asks for. An option for another provider than the credential's is ignored. */
export interface GenerateOptions {
  /** The ID of the stored credential to call with. Its provider is the one called. */
  credential: string;
  /** Default: the provider's fast model. An OpenAI-compatible server has no default. */
  model?: string;
  /**
   * How hard the model is to think, the same for every provider: one of the values the model's
   * descriptor lists (`AiReasoning`). The plugin puts it in the provider's own terms. A value the
   * model does not take asks nothing.
   */
  reasoning?: string;
  /** The thinking tokens for the reasoning "budget", within the limits the model's descriptor gives. */
  reasoningBudget?: number;
  /** Gemini, also through Firebase and Antigravity. */
  temperature?: number;
  /** Gemini, also through Firebase: asks it to block no answer for its content. */
  unfiltered?: boolean;
  /** DeepSeek: the system prompt of a call that asks for JSON, in place of the plugin's own. */
  deepSeekJsonSystemPrompt?: string;
  /** How often a request that failed and may succeed later is sent again. Default 1. */
  maxRetries?: number;
  /** "application/json" asks for a JSON answer, in each provider's own way. */
  responseMimeType?: string;
  signal?: AbortSignalLike | null;
  /** Per request. Default 90 seconds. */
  timeoutMs?: number;
  maxOutputTokens?: number | null;
  /** What the call belongs to, such as a chat. A server that keeps sessions gets one per scope. */
  scope?: string;
  /** The registered feature the call is made for (`registerFeatures`), which the session's usage counts its answers under. */
  feature?: AiFeatureRef;
}

/** The tokens one answer took. */
export interface Usage {
  model: string;
  /** Both 0 when `tokens` is 'unknown'. */
  inTok: number;
  outTok: number;
  /**
   * Where the counts are from: the provider reported them, or it gave none and a token was taken as
   * four characters, or it gave none and no count was made, as for an embedding.
   */
  tokens: 'reported' | 'estimated' | 'unknown';
  cacheHitTok: number;
  cacheMissTok: number;
  /** The call's USD cost when the provider reports it directly, as OpenRouter does. */
  cost?: number;
}

/**
 * Sends the request at once, alongside the calls still waiting for their answers: a plugin whose
 * calls should wait for each other queues them itself. Never rejects: a call that fails resolves to
 * a failure, with the tokens of every answer the provider gave, those without a usable text included.
 */
export type Generate = (prompt: string, opts: GenerateOptions) => Promise<AiResult<AiGeneration>>;

const OPENAI_JSON_SYSTEM =
  'Return only valid JSON. Do not output markdown fences, explanations, comments, or trailing text.';
const DEEPSEEK_JSON_SYSTEM =
  'You are a strict JSON API. Return only one valid json object that matches the requested shape. Do not output markdown fences, explanations, comments, or trailing text. If there is no useful result, return the empty object shape requested by the user.';
/** Claude's effort levels. A call that names none of them gets the model's default. */
const ANTHROPIC_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
/** Claude's answer and its thinking share max_tokens, so a call that sets no limit leaves room for both. */
const ANTHROPIC_MAX_TOKENS = 16_000;
/** OpenRouter's normalized reasoning effort levels. A call that names none of them leaves reasoning unset. */
const OPENROUTER_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** One form of a request to try, for servers that differ in what they accept. */
interface Shape {
  /** Tells it from the request's other shapes, to remember the one a server took. */
  id: string;
  /** Whether it asks for JSON mode, which some servers answer with nothing, so that the next shape is worth trying. */
  json: boolean;
  /** Whether it uses something a server may reject with a 400, so that the next shape is worth trying. */
  optional: boolean;
  maxOutputTokens?: number;
  tokenField?: Ask['tokenField'];
  reasoning?: AskReasoning;
}

/** Where a chat completions request states the reasoning effort: `reasoning_effort`, `reasoning.effort`, or nowhere. */
type ReasoningStyle = 'flat' | 'nested' | 'none';

interface Variant {
  withJsonMode: boolean;
  tokenField: 'max_tokens' | 'max_completion_tokens' | null;
  reasoningStyle: ReasoningStyle;
}

function variantId(variant: Variant): string {
  return [
    variant.withJsonMode ? 'json' : 'plain',
    variant.tokenField || 'no_token',
    variant.reasoningStyle,
  ].join('|');
}

/**
 * The request shapes to try in turn, since OpenAI-compatible servers differ in what they accept:
 * with the reasoning effort in each of `reasoningStyles`, then without it; with JSON mode, then
 * without it; and with a token limit, under its older name, then under its newer one.
 */
function buildOpenAICompatVariants(
  jsonMode: boolean,
  limited: boolean,
  reasoningStyles: Array<'flat' | 'nested'>,
): Array<Variant> {
  const token = limited ? 'max_tokens' : null;
  const jsonModes = jsonMode ? [true, false] : [false];
  return [
    ...reasoningStyles.map((reasoningStyle): Variant => ({
      withJsonMode: jsonMode,
      tokenField: token,
      reasoningStyle,
    })),
    ...jsonModes.map((withJsonMode): Variant => ({
      withJsonMode,
      tokenField: token,
      reasoningStyle: 'none',
    })),
    ...(limited
      ? jsonModes.map((withJsonMode): Variant => ({
          withJsonMode,
          tokenField: 'max_completion_tokens',
          reasoningStyle: 'none',
        }))
      : []),
  ];
}

/** What an answer without a text says of itself. */
interface Empty {
  /** The one word it gives as the reason it ended, or ''. */
  reason: string;
  /** Whether the model thought and then wrote nothing. */
  thought: boolean;
}

/** One provider's request. */
interface ProviderRequest {
  /** The system prompts, in order. */
  system?: Array<string>;
  /** Asks for JSON in every shape. A shape's own `json` is for servers that may not take it. */
  json?: boolean;
  temperature?: number;
  unfiltered?: boolean;
  /** The shapes each attempt tries in turn. The one a server answered is tried first by later calls with the same `cacheKey`. */
  shapes: Array<Shape>;
  cacheKey?: string;
  /** The message for an answer without a text. */
  empty: (answer: Empty) => string;
}

/** The one shape of a request that servers all take the same way. */
const only = (shape: Partial<Shape>): Array<Shape> => [
  { id: '', json: false, optional: false, ...shape },
];

const bracketed = (reason: string): string => (reason ? ` [${reason}]` : '');
const emptyGemini = ({ reason }: Empty): string =>
  reason ? `AI 응답이 비어 있음: ${reason}` : 'AI 응답이 비어 있음';
const emptyClaude = ({ reason }: Empty): string =>
  reason === 'max_tokens'
    ? 'Claude 응답이 max_tokens 제한으로 잘림'
    : reason === 'refusal'
      ? 'Claude가 응답을 거부함'
      : `Claude 최종 응답이 비어 있음${bracketed(reason)}`;
const emptyOpenAI = ({ reason }: Empty): string =>
  reason === 'length'
    ? 'OpenAI 호환 응답이 max_tokens 또는 컨텍스트 제한으로 잘림'
    : `OpenAI 호환 최종 응답이 비어 있음${bracketed(reason)}`;

/** The first item of a list a provider answered with, or an empty object. */
const firstOf = (list: unknown): Record<string, unknown> => {
  const first: unknown = Array.isArray(list) ? list[0] : undefined;
  return isRecord(first) ? first : {};
};

/** A request to a Gemini model, which the Gemini API and Firebase AI Logic take alike. */
function geminiRequest(
  opts: GenerateOptions,
  model: string,
  { thinkingConfig = {} }: ProviderReasoning,
  json: boolean,
): ProviderRequest {
  const google = (thinking: typeof thinkingConfig) => ({
    maxOutputTokens: opts.maxOutputTokens ?? undefined,
    reasoning: { thinkingConfig: thinking },
  });
  const request = {
    json,
    temperature: opts.temperature,
    unfiltered: opts.unfiltered,
    empty: emptyGemini,
  };
  if (thinkingConfig.thinkingLevel !== 'minimal') {
    return { ...request, shapes: only(google(thinkingConfig)) };
  }
  // A model that does not take the "minimal" thinking level is asked with "low".
  return {
    ...request,
    shapes: [
      { id: 'minimal', json: false, optional: true, ...google(thinkingConfig) },
      { id: 'low', json: false, optional: false, ...google({ thinkingLevel: 'low' }) },
    ],
    cacheKey: `${opts.credential}|${model}|minimal`,
  };
}

function deepSeekRequest(
  opts: GenerateOptions,
  reasoning: ProviderReasoning,
  json: boolean,
): ProviderRequest {
  const thinking = reasoning.deepSeekThinking !== false;
  return {
    json,
    // DeepSeek refuses JSON mode unless a prompt names JSON.
    system: json
      ? ['Return JSON.', (opts.deepSeekJsonSystemPrompt || '').trim() || DEEPSEEK_JSON_SYSTEM]
      : undefined,
    shapes: only({
      maxOutputTokens: opts.maxOutputTokens ?? undefined,
      reasoning: {
        thinking,
        ...(thinking ? { effort: reasoning.deepSeekReasoning ?? 'high' } : null),
      },
    }),
    empty: ({ reason, thought }) =>
      reason === 'length'
        ? 'DeepSeek 응답이 max_tokens 또는 컨텍스트 제한으로 잘림'
        : `DeepSeek 최종 응답이 비어 있음${thought ? ' (reasoning_content만 반환됨)' : ''}${bracketed(reason)}`,
  };
}

function anthropicRequest(
  opts: GenerateOptions,
  { effort = '' }: ProviderReasoning,
  json: boolean,
): ProviderRequest {
  return {
    system: json ? [OPENAI_JSON_SYSTEM] : undefined,
    shapes: only({
      maxOutputTokens: opts.maxOutputTokens ?? ANTHROPIC_MAX_TOKENS,
      // Current models think adaptively and take no thinking budget: the effort sets how much.
      ...(ANTHROPIC_EFFORTS.has(effort) ? { reasoning: { effort } } : null),
    }),
    empty: emptyClaude,
  };
}

function openRouterRequest(
  opts: GenerateOptions,
  model: string,
  reasoning: ProviderReasoning,
  json: boolean,
): ProviderRequest {
  const effort = OPENROUTER_EFFORTS.has(reasoning.effort || '') ? reasoning.effort : undefined;
  const limited = opts.maxOutputTokens != null;
  const shape = (withJson: boolean, withReasoning: boolean): Shape => ({
    id: `${withJson ? 'json' : 'plain'}|${withReasoning ? 'reasoning' : 'none'}`,
    json: withJson,
    optional: withJson || withReasoning,
    maxOutputTokens: opts.maxOutputTokens ?? undefined,
    reasoning: withReasoning && effort ? { effort, nested: true } : undefined,
  });
  return {
    system: json ? [OPENAI_JSON_SYSTEM] : undefined,
    shapes: [
      ...(json && effort ? [shape(true, true)] : []),
      ...(json ? [shape(true, false)] : []),
      ...(effort ? [shape(false, true)] : []),
      shape(false, false),
    ],
    cacheKey: ['openrouter', model, json, limited, effort].join('|'),
    empty: ({ reason, thought }) =>
      reason === 'length'
        ? 'OpenRouter 응답이 max_tokens 또는 컨텍스트 제한으로 잘림'
        : `OpenRouter 최종 응답이 비어 있음${thought ? ' (reasoning만 반환됨)' : ''}${bracketed(reason)}`,
  };
}

/** The reasoning effort a Responses request states, when it states one. */
const responsesEffort = (effort: string): AskReasoning | undefined =>
  effort && !['off', 'default', 'none'].includes(effort) ? { effort } : undefined;

function openAIRequest(
  opts: GenerateOptions,
  credential: Credential,
  { effort = '' }: ProviderReasoning,
  json: boolean,
): ProviderRequest {
  const format = normalizeOpenAIFormat(credential.format);
  const system = json ? [OPENAI_JSON_SYSTEM] : undefined;
  const limit = opts.maxOutputTokens ?? undefined;
  if (format === 'anthropic_messages') {
    return {
      system,
      shapes: only({ maxOutputTokens: Math.max(1, limit || 4096) }),
      empty: emptyOpenAI,
    };
  }
  const cacheKey = [credential.baseUrl, format, opts.model, json, limit != null, effort].join('|');
  if (format === 'responses') {
    const reasoning = responsesEffort(effort);
    const shape = (withJson: boolean, withReasoning: boolean): Shape => ({
      id: `${withJson ? 'json' : 'plain'}|${withReasoning ? 'reasoning' : 'none'}`,
      json: withJson,
      optional: withJson || withReasoning,
      maxOutputTokens: limit,
      reasoning: withReasoning ? reasoning : undefined,
    });
    return {
      system,
      shapes: [
        ...(json ? [shape(true, !!reasoning)] : []),
        ...(reasoning ? [shape(false, true)] : []),
        shape(false, false),
      ],
      cacheKey,
      empty: emptyOpenAI,
    };
  }
  // OpenRouter documents the nested form; most other servers take the flat one.
  const styles: Array<'flat' | 'nested'> =
    !effort || effort === 'off'
      ? []
      : /openrouter\.ai/i.test(credential.baseUrl)
        ? ['nested', 'flat']
        : ['flat', 'nested'];
  return {
    system,
    shapes: buildOpenAICompatVariants(json, limit != null, styles).map((variant) => ({
      id: variantId(variant),
      json: variant.withJsonMode,
      optional:
        variant.withJsonMode ||
        variant.tokenField === 'max_tokens' ||
        variant.reasoningStyle !== 'none',
      maxOutputTokens: variant.tokenField ? limit : undefined,
      tokenField: variant.tokenField ?? undefined,
      reasoning:
        variant.reasoningStyle === 'none'
          ? undefined
          : { effort, nested: variant.reasoningStyle === 'nested' },
    })),
    cacheKey,
    empty: emptyOpenAI,
  };
}

/** Codex's backend stores nothing, takes instructions only as a field and requires them, and takes no token limit. */
const codexRequest = ({ effort = '' }: ProviderReasoning, json: boolean): ProviderRequest => ({
  system: [json ? OPENAI_JSON_SYSTEM : CODEX_INSTRUCTIONS],
  shapes: only({ reasoning: responsesEffort(effort) }),
  empty: ({ reason }) => `Codex 최종 응답이 비어 있음${bracketed(reason)}`,
});

function requestOf(
  opts: GenerateOptions,
  credential: Credential,
  model: string,
  reasoning: ProviderReasoning,
): ProviderRequest {
  const json = !!opts.responseMimeType?.includes('json');
  switch (credential.provider) {
    case 'gemini':
    case 'firebase':
      return geminiRequest(opts, model, reasoning, json);
    case 'antigravity':
      return {
        json,
        system: json ? [OPENAI_JSON_SYSTEM] : undefined,
        temperature: opts.temperature,
        shapes: only({ maxOutputTokens: opts.maxOutputTokens ?? undefined }),
        empty: emptyGemini,
      };
    case 'deepseek':
      return deepSeekRequest(opts, reasoning, json);
    case 'anthropic':
      return anthropicRequest(opts, reasoning, json);
    case 'openrouter':
      return openRouterRequest(opts, model, reasoning, json);
    case 'openai':
      return openAIRequest(opts, credential, reasoning, json);
    case 'codex':
      return codexRequest(reasoning, json);
  }
}

/** A call's reasoning as the provider takes it. A call that names none asks for the model's own. */
export function reasoningFor(
  opts: Pick<GenerateOptions, 'model' | 'reasoning' | 'reasoningBudget'>,
  { provider }: Credential,
  customModels: ReadonlyArray<CustomModel>,
): ProviderReasoning {
  const model = opts.model || defaultModel(provider);
  const reasoning = opts.reasoning ?? (opts.reasoningBudget == null ? 'default' : 'budget');
  return providerReasoning(
    provider,
    model,
    reasoning,
    opts.reasoningBudget,
    reasoningOverride(provider, model, customModels),
  );
}

/**
 * How a request states a reasoning, as the shapes a request with it tries in turn:
 * the next is for a server that rejects one that is `optional` with a 400.
 */
export const reasoningShapes = (
  credential: Credential,
  model: string,
  reasoning: ProviderReasoning,
): Array<Pick<Shape, 'optional' | 'reasoning'>> =>
  requestOf({ credential: credential.id, model }, credential, model, reasoning).shapes;

/** The result of a call that was never sent. */
const unsent = (error: AiError): AiResult<AiGeneration> => ({
  ok: false,
  error,
  usage: [],
  retries: 0,
});

/**
 * The requester. `stored` gives the credential with an ID as it is when a call starts, and
 * `renewed` stores the tokens a ChatGPT or Antigravity sign-in was renewed with, unless `renew` is
 * given, which then renews them. `backoffMs` is the
 * wait before the first retry, which doubles with each one after it. `warn` is told what a provider
 * said when it refused a request or answered without a text, which the result leaves out.
 */
export function createGenerate(
  fetch: typeof globalThis.fetch,
  stored: (id: string) => Credential | undefined,
  options: {
    renewed?: (id: string, tokens: Partial<Credential>) => void;
    renew?: Renew;
    backoffMs?: number;
    customModels?: () => ReadonlyArray<CustomModel>;
    warn?: (message: string) => void;
  } = {},
): Generate {
  const { renewed = () => {}, backoffMs = 1000, warn = () => {} } = options;
  const renew = options.renew ?? createRenew(fetch, renewed);
  /** Per request kind, the ID of the shape a server answered last. */
  const shapeCache = new Map<string, string>();
  const openCodeSessions = new Map<string, string>();

  /** OpenCode's server keeps a session per scope, which a header names. */
  function openCodeHeaders(scope: string): Record<string, string> {
    let id = openCodeSessions.get(scope);
    if (!id) {
      id = `crack-lore-${Date.now().toString(36)}${uid(8)}`;
      openCodeSessions.set(scope, id);
    }
    return { 'x-opencode-session': id, 'user-agent': 'crack-lore-injector/1.4' };
  }

  return async (prompt, opts) => {
    // Read when the call starts, so that it has the tokens a call before it renewed.
    const credential = stored(opts.credential);
    if (!credential) {
      return unsent(missingConnection());
    }
    const { signal } = opts;
    if (signal?.aborted) {
      return unsent(cancelled());
    }
    const reasoning = reasoningFor(opts, credential, options.customModels?.() ?? []);
    let resent = 0;
    const made = providerModel({
      fetch,
      timeoutMs: opts.timeoutMs ?? 90_000,
      signal,
      credential,
      model: opts.model,
      effort: reasoning.effort,
      headers:
        credential.provider === 'openai' &&
        /(^|\.)opencode\.ai$/i.test(hostOf(credential.baseUrl.trim()))
          ? openCodeHeaders(opts.scope || 'global')
          : undefined,
      renew,
      warn,
      resent: () => {
        resent++;
      },
    });
    if (isError(made)) {
      return unsent(made);
    }
    const model = made;

    const request = requestOf(
      opts,
      credential,
      opts.model || defaultModel(credential.provider),
      reasoning,
    );
    const { cacheKey, empty } = request;
    const cached = cacheKey ? shapeCache.get(cacheKey) : undefined;
    const shapes = [
      ...request.shapes.filter((shape) => shape.id === cached),
      ...request.shapes.filter((shape) => shape.id !== cached),
    ];
    const usage: Array<Usage> = [];

    /**
     * Tries the request's shapes in turn, going on to the next when a server rejects an optional one
     * with a 400 or answers a JSON one with nothing. An answer without a text is billed like any other.
     */
    async function attempt(): Promise<{ value: AiGeneration } | AiError> {
      for (let index = 0; ; index++) {
        const shape = shapes[index];
        const more = index < shapes.length - 1;
        const asked = await model.ask(
          {
            system: request.system ?? [],
            temperature: request.temperature,
            maxOutputTokens: shape.maxOutputTokens,
            json: request.json || shape.json,
            unfiltered: request.unfiltered,
            tokenField: shape.tokenField,
            reasoning: shape.reasoning,
          },
          model.protocol.start(prompt),
        );
        if (isError(asked)) {
          if (asked.status === 400 && shape.optional && more) {
            continue;
          }
          return asked;
        }
        const { answer, body, status } = asked;
        const written = textOf(answer);
        // A model that declines says so apart from its answer, and that is no answer.
        const text = answer.refusal || !written.trim() ? '' : written;
        usage.push(
          answer.usage.tokens === 'reported'
            ? { model: model.id, ...answer.usage }
            : {
                model: model.id,
                ...answer.usage,
                inTok: Math.ceil(prompt.length / 4),
                outTok: Math.ceil(text.length / 4),
                tokens: 'estimated',
              },
        );
        const { finishReason } = answer;
        if (text) {
          if (cacheKey) {
            shapeCache.set(cacheKey, shape.id);
          }
          return { value: { text, ...(finishReason ? { finishReason } : null) } };
        }
        if (shape.json && more) {
          continue;
        }
        const feedback = isRecord(body.promptFeedback) ? body.promptFeedback : {};
        const said =
          answer.refusal || feedback.blockReasonMessage || firstOf(body.candidates).finishMessage;
        if (typeof said === 'string' && said) {
          warn(`The model answered without a text: ${logged(said)}`);
        }
        return {
          code: 'invalid-response',
          message: empty({
            reason: reasonWord(feedback.blockReason || finishReason),
            thought: answer.said.some((each) => each.type === 'reasoning' && !!each.text),
          }),
          status,
          retryable: true,
        };
      }
    }

    const result = await retrying(attempt, {
      limit: Math.max(0, Math.floor(opts.maxRetries ?? 1)),
      backoffMs,
      maxBackoffMs: 10 * backoffMs,
      signal,
      usage,
    });
    return { ...result, retries: result.retries + resent };
  };
}
