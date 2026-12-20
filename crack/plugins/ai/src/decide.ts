// Decision models: models that answer typed questions about a state with probabilities instead of
// text. Three APIs serve them, each with its own request shape: OpenRouter's Decisions API
// (TypeSafe's Jev and others, openrouter.ai/docs/guides/community/jev), OpenAI's
// (platform.openai.com/docs/guides/decisions, GPT-6 Luna), and Gemini's (Gemini Decision). Only
// yes-or-no questions are asked here.
import type { AbortSignalLike } from '@azure/abort-controller';
import { timedOut, timeoutSignal } from '../../lib/timeout.ts';
import { errorMessage, isRecord } from '../../lib/util.ts';
import type { Credential, Provider } from './credentials.ts';
import type { Option, OptionGroup } from '../../lib/kit.tsx';

export type DecisionProvider = 'openrouter' | 'openai' | 'gemini';

/** OpenAI's Decisions API serves this model alone. */
export const OPENAI_DECISION_MODEL = 'gpt-6-luna';
export const GEMINI_DECISION_MODELS = ['gemini-decision-2', 'gemini-decision-1'];
export const OPENROUTER_DECISION_MODEL = '~typesafe/jev-latest';
/** OpenRouter's latest aliases of the general decision models, each following the newest model of its family, by maker. */
export const OPENROUTER_DECISION_MODELS: OptionGroup[] = [
  ['TypeSafe', [['Jev', OPENROUTER_DECISION_MODEL]]],
  ['Google', [['Gemini Decision', '~google/gemini-decision-latest']]],
  ['Perplexity', [['Decider', '~perplexity/pplx-decider-latest'], ['Decider Flash', '~perplexity/pplx-decider-flash-latest']]],
  ['Liquid AI', [['d1', '~liquid/d1-latest'], ['d1-ultra', '~liquid/d1-ultra-latest']]],
];

/** The Decisions API a credential's provider has, or null when it has none. */
export function decisionProviderOf(provider: Provider): DecisionProvider | null {
  return provider === 'gemini' || provider === 'openai' || provider === 'openrouter' ? provider : null;
}

/** The decision model a Decisions API is asked when the call names none. */
export function defaultDecisionModel(provider: DecisionProvider): string {
  return provider === 'openai' ? OPENAI_DECISION_MODEL : provider === 'gemini' ? GEMINI_DECISION_MODELS[0] : OPENROUTER_DECISION_MODEL;
}

/** The decision models a Decisions API offers, by maker. */
export function decisionModels(provider: DecisionProvider): OptionGroup[] {
  if (provider === 'openai') return [['OpenAI', [['GPT-6 Luna', OPENAI_DECISION_MODEL]]]];
  return provider === 'gemini' ? [['Google', GEMINI_DECISION_MODELS.map((id): Option => [id, id])]] : OPENROUTER_DECISION_MODELS;
}

/** A question whose answer is the probability that its statement is true. */
export interface NoulQuestion {
  instructions: string;
  criteria: { true: string; false: string };
}

export interface DecisionRequest {
  provider: DecisionProvider;
  key: string;
  /** The OpenAI-compatible server's URL, as the credential has it. */
  baseUrl?: string;
  model: string;
  /** What the questions are about. */
  state: Record<string, unknown>;
  questions: Record<string, NoulQuestion>;
  /** Default 15 seconds. */
  timeoutMs?: number;
  signal?: AbortSignalLike | null;
}

/** The probability of each question's statement, by question ID, with the tokens it took, or why there is none. */
export type DecisionAnswer = { nouls: Record<string, number>; inTok: number; outTok: number; cost?: number } | { error: string };

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/decisions';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';

/** The Decisions endpoint of an OpenAI-compatible server, from the URL its credential names for chat. */
export function openAIDecisionsUrl(baseUrl: string): string {
  let base = baseUrl.trim().replace(/\/+$/, '').replace(/\/(chat\/completions|responses|messages)$/i, '');
  if (/^https?:\/\/api\.openai\.com$/i.test(base)) base += '/v1';
  return `${base}/decisions`;
}

interface Wire {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  /** The probability each question's statement is true, by question ID, or why the answer has none. */
  read(body: Record<string, unknown>): Record<string, number> | string;
  /** Input and output tokens. */
  tokens(usage: Record<string, unknown>): [number, number];
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

function wireOf({ provider, key, baseUrl, model, state, questions }: DecisionRequest): Wire {
  const ids = Object.keys(questions);
  const json = { 'Content-Type': 'application/json' };
  if (provider === 'openai') {
    return {
      url: openAIDecisionsUrl(baseUrl || 'https://api.openai.com'),
      headers: { ...json, Authorization: `Bearer ${key}` },
      // A predicate has no criteria, so they go in its instructions.
      body: {
        model,
        input: [{ role: 'user', content: [{ type: 'input_json', data: state }] }],
        questions: ids.map((id) => ({ type: 'predicate', name: id, instructions: `${questions[id].instructions}\nTrue when: ${questions[id].criteria.true}\nFalse when: ${questions[id].criteria.false}` })),
      },
      read(body) {
        const answers = Array.isArray(body.answers) ? body.answers.filter(isRecord) : [];
        const out: Record<string, number> = {};
        for (const id of ids) {
          const answer = answers.find((item) => item.name === id);
          if (answer?.type === 'refusal') return `"${id}" 답변 거부`;
          const probability = num(answer?.probability);
          if (probability === undefined) return `"${id}" 답 없음`;
          out[id] = probability;
        }
        return out;
      },
      tokens: (usage) => [num(usage.input_tokens) ?? 0, num(usage.output_tokens) ?? 0],
    };
  }
  const readNouls = (body: Record<string, unknown>): Record<string, number> | string => {
    const answers = isRecord(body.answers) ? body.answers : {};
    const out: Record<string, number> = {};
    for (const id of ids) {
      const answer = answers[id];
      const noul = num(isRecord(answer) ? answer.noul : undefined);
      if (noul === undefined) return `"${id}" 답 없음`;
      out[id] = noul;
    }
    return out;
  };
  if (provider === 'gemini') {
    return {
      url: GEMINI_URL,
      headers: { ...json, 'x-goog-api-key': key },
      body: {
        model,
        input: JSON.stringify(state, null, 2),
        questions: Object.fromEntries(ids.map((id) => [id, { type: 'noul', instructions: questions[id].instructions, criteria: { true_description: questions[id].criteria.true, false_description: questions[id].criteria.false } }])),
      },
      read(body) {
        const feedback = isRecord(body.prompt_feedback) ? body.prompt_feedback : {};
        if (typeof feedback.block_reason === 'string') return `입력 차단됨 (${feedback.block_reason})`;
        return readNouls(body);
      },
      tokens: (usage) => [num(usage.total_input_tokens) ?? 0, num(usage.total_output_tokens) ?? 0],
    };
  }
  return {
    url: OPENROUTER_URL,
    headers: { ...json, Authorization: `Bearer ${key}` },
    body: { model, state, questions: Object.fromEntries(ids.map((id) => [id, { type: 'noul', ...questions[id] }])) },
    read: readNouls,
    tokens: (usage) => [num(usage.input_tokens) ?? 0, num(usage.output_tokens) ?? 0],
  };
}

/** Asks a Decisions API. Never rejects: a call that fails or is aborted resolves to an error. */
export async function requestDecision(fetch: typeof globalThis.fetch, request: DecisionRequest): Promise<DecisionAnswer> {
  const wire = wireOf(request);
  const timeoutMs = request.timeoutMs ?? 15000;
  let text: string;
  try {
    const response = await fetch(wire.url, { method: 'POST', headers: wire.headers, body: JSON.stringify(wire.body), signal: timeoutSignal(timeoutMs, request.signal) });
    text = await response.text();
    if (!response.ok) return { error: `HTTP ${response.status}${errorDetail(text)}` };
  } catch (error) {
    if (timedOut(error, request.signal)) return { error: `타임아웃 (${Math.round(timeoutMs / 1000)}초)` };
    return { error: request.signal?.aborted ? 'aborted' : errorMessage(error) };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: '응답 해석 실패' };
  }
  const fields = isRecord(body) ? body : {};
  const nouls = wire.read(fields);
  if (typeof nouls === 'string') return { error: nouls };
  const usage = isRecord(fields.usage) ? fields.usage : {};
  const [inTok, outTok] = wire.tokens(usage);
  return { nouls, inTok, outTok, cost: num(usage.cost) };
}

/** What one call to `Decide` asks for. */
export interface DecideOptions {
  /** The ID of the stored credential to call with. Its provider's Decisions API is the one called. */
  credential: string;
  /** Default: the provider's decision model. */
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignalLike | null;
}

/** Asks the decision model of the credential's provider the questions about the state. Never rejects. */
export type Decide = (state: Record<string, unknown>, questions: Record<string, NoulQuestion>, options: DecideOptions) => Promise<DecisionAnswer>;

export function createDecide(fetch: typeof globalThis.fetch, credentialOf: (id: string) => Credential | undefined): Decide {
  return async (state, questions, { credential: id, model, timeoutMs, signal }) => {
    const credential = credentialOf(id);
    if (!credential) return { error: '연결 없음' };
    const provider = decisionProviderOf(credential.provider);
    if (!provider) return { error: '판단 모델 API가 없는 연결' };
    if (!credential.key) return { error: 'API 키 없음' };
    return requestDecision(fetch, { provider, key: credential.key, baseUrl: credential.baseUrl, model: model || defaultDecisionModel(provider), state, questions, timeoutMs, signal });
  };
}

/** The error message in a failed response's body, as \" message\", or ''. */
function errorDetail(text: string): string {
  try {
    const body: unknown = JSON.parse(text);
    const error = isRecord(body) ? body.error : undefined;
    const message = isRecord(error) ? error.message : undefined;
    return typeof message === 'string' && message ? ` ${message.slice(0, 200)}` : '';
  } catch {
    return text ? ` ${text.slice(0, 200).replace(/\n/g, ' ')}` : '';
  }
}
