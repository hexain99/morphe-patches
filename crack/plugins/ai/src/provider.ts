// A connection as a model to ask, for everything that asks a model to write (generate.ts) or to
// call tools (agent.ts): the format its provider speaks (protocol.ts), the address and headers of
// its requests, and the plugin's own sending and errors (call.ts), those of a ChatGPT or
// Antigravity sign-in the way the sign-in's CLI sends them (signin.ts).
import { isRecord } from '../../lib/util.ts';
import { wireModel } from './antigravity.ts';
import { isError, logged, post, refused, unreadable } from './call.ts';
import { firebaseApp, normalizeOpenAIFormat } from './credentials.ts';
import { defaultModel } from './models.ts';
import { PROTOCOLS } from './protocol.ts';
import type { Answer, Ask, Format, Protocol } from './protocol.ts';
import type { AiError } from './result.ts';
import { antigravitySend, codexSend } from './signin.ts';
import type { Outgoing, Send, SignIn } from './signin.ts';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const FIREBASE_BASE = 'https://firebasevertexai.googleapis.com/v1beta';
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const CODEX_URL = 'https://chatgpt.com/backend-api/codex/responses';
const ANTHROPIC_VERSION = '2023-06-01';

export function hostOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url);
  return match ? match[1].toLowerCase() : '';
}

function pathOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+([^?#]*)/i.exec(url);
  return match ? match[1] : '';
}

export function normalizeOpenAICompatUrl(
  baseUrl: string | undefined,
  format: string | undefined,
): string {
  let base = (baseUrl || '').trim();
  if (!base) {
    return '';
  }
  const normalized = normalizeOpenAIFormat(format);
  if (normalized === 'custom') {
    return base;
  }
  base = base.replace(/\/+$/, '');
  const suffix =
    normalized === 'responses'
      ? '/responses'
      : normalized === 'anthropic_messages'
        ? '/messages'
        : '/chat/completions';
  if (base.toLowerCase().endsWith(suffix)) {
    return base;
  }
  const path = pathOf(base);
  if ((!path || path === '/') && /(^|\.)api\.(openai|anthropic)\.com$/i.test(hostOf(base))) {
    base += '/v1';
  }
  return base + suffix;
}

/** A Gemini model's name as part of an address. A name may hold slashes, as a tuned model's does. */
function geminiName(model: string): string {
  return model
    .trim()
    .replace(/^models\//, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

/** Firebase AI Logic takes the thinking level in upper case. */
function firebaseRequest(request: Outgoing): Outgoing {
  const body: unknown = JSON.parse(request.body);
  const config = isRecord(body) && isRecord(body.generationConfig) ? body.generationConfig : {};
  const thinking = config.thinkingConfig;
  if (!isRecord(thinking) || typeof thinking.thinkingLevel !== 'string') {
    return request;
  }
  thinking.thinkingLevel = thinking.thinkingLevel.toUpperCase();
  return { ...request, body: JSON.stringify(body) };
}

/** Whom a call asks, and how its requests are sent. */
export interface ModelCall extends Omit<SignIn, 'resent'> {
  /** Default: the provider's fast model. An OpenAI-compatible server has no default. */
  model?: string;
  /** The thinking level that picks an Antigravity model's route. Default: the model's own. */
  effort?: string;
  /** Headers an OpenAI-compatible server gets besides the format's own, their names in lower case. */
  headers?: Record<string, string>;
  /** Told each time a sign-in sends a request again by itself: with a renewed token, or to another host. */
  resent?: () => void;
}

/** An answer that arrived and was read. */
export interface Asked {
  answer: Answer;
  /** The answer as the provider wrote it, for what only one provider says. */
  body: Record<string, unknown>;
  status: number;
}

export interface ProviderModel {
  /** The model's name in the usage a call reports. */
  id: string;
  protocol: Protocol;
  /** Sends one request with the conversation `turns`, and resolves to its answer or to why there is none. Never rejects. */
  ask(
    ask: Omit<Ask, 'model' | 'unstreamed'>,
    turns: ReadonlyArray<unknown>,
  ): Promise<Asked | AiError>;
}

const unsigned = (message: string): AiError => ({
  code: 'authentication',
  message,
  retryable: false,
});
const incomplete = (message: string): AiError => ({
  code: 'unsupported-operation',
  message,
  retryable: false,
});

/** The model of the call's credential, or why it has none. */
export function providerModel(call: ModelCall): ProviderModel | AiError {
  const { credential, warn } = call;
  const { key } = credential;
  const id = call.model || defaultModel(credential.provider);
  const signIn: SignIn = { ...call, resent: call.resent ?? (() => {}) };
  const plain: Send = (request) => post(call.fetch, request, call.timeoutMs, call.signal);
  // OpenRouter and the servers that copy Chat Completions may stream unless told not to.
  const unstreamed = credential.provider === 'openrouter' || credential.provider === 'openai';

  /** `wire` is the model's name in a request, and `name` its name in the usage. */
  const made = (
    format: Format,
    url: string,
    headers: Record<string, string>,
    send: Send = plain,
    wire = id,
    name = id,
  ): ProviderModel => {
    const protocol = PROTOCOLS[format];
    return {
      id: name,
      protocol,
      async ask(ask, turns) {
        const response = await send({
          url,
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify(protocol.body({ ...ask, model: wire, unstreamed }, turns)),
        });
        if (isError(response)) {
          return response;
        }
        const { status } = response;
        if (!response.ok) {
          warn(`The request was refused: HTTP ${status} ${logged(response.text)}`);
          return refused(status);
        }
        try {
          const body: unknown = JSON.parse(response.text);
          if (!isRecord(body)) {
            throw new Error('not an object');
          }
          return { answer: protocol.read(body), body, status };
        } catch (error) {
          warn(`The answer cannot be read: ${logged(String(error))}`);
          return unreadable(status);
        }
      },
    };
  };
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  switch (credential.provider) {
    case 'gemini':
      if (!key) {
        return unsigned('API 키 누락');
      }
      return made('gemini', `${GEMINI_BASE}/models/${geminiName(id)}:generateContent`, {
        'x-goog-api-key': key,
      });
    case 'firebase': {
      const app = firebaseApp(credential.firebaseConfig);
      if (!app.apiKey || !app.projectId) {
        return unsigned('Firebase 설정에서 apiKey와 projectId를 찾지 못함');
      }
      const project = `projects/${encodeURIComponent(app.projectId)}`;
      const path =
        credential.firebaseBackend === 'vertexAI'
          ? `${project}/locations/${encodeURIComponent(credential.firebaseLocation || 'global')}/publishers/google`
          : project;
      return made(
        'gemini',
        `${FIREBASE_BASE}/${path}/models/${geminiName(id)}:generateContent`,
        {
          'x-goog-api-key': app.apiKey,
          'x-goog-api-client': 'gl-js/fire-cuai',
          ...(app.appId ? { 'x-firebase-appid': app.appId } : null),
        },
        (request) => plain(firebaseRequest(request)),
      );
    }
    case 'deepseek':
      if (!key) {
        return unsigned('DeepSeek API 키 누락');
      }
      return made('chat', DEEPSEEK_URL, bearer(key));
    case 'anthropic':
      if (!key) {
        return unsigned('Anthropic API 키 누락');
      }
      return made('messages', ANTHROPIC_URL, {
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
      });
    case 'openrouter':
      if (!key) {
        return unsigned('OpenRouter API 키 누락');
      }
      return made('chat', OPENROUTER_URL, bearer(key));
    case 'openai': {
      const format = normalizeOpenAIFormat(credential.format);
      const url = normalizeOpenAICompatUrl(credential.baseUrl, format);
      if (!url) {
        return incomplete('OpenAI 호환 URL 누락');
      }
      if (!key) {
        return unsigned('OpenAI 호환 API 키 누락');
      }
      if (!id) {
        return incomplete('OpenAI 호환 모델명 누락');
      }
      if (format === 'anthropic_messages') {
        return made('messages', url, {
          // Anthropic takes the key in a header of its own, and the servers that copy its format as a token.
          ...(/(^|\.)anthropic\.com$/i.test(hostOf(url)) ? { 'x-api-key': key } : bearer(key)),
          'anthropic-version': ANTHROPIC_VERSION,
          ...call.headers,
        });
      }
      return made(format === 'responses' ? 'responses' : 'chat', url, {
        ...bearer(key),
        ...call.headers,
      });
    }
    case 'codex':
      if (!credential.refreshToken) {
        return unsigned('ChatGPT 로그인 필요');
      }
      return made('responses', CODEX_URL, {}, codexSend(signIn));
    case 'antigravity': {
      if (!credential.refreshToken) {
        return unsigned('Google 로그인 필요');
      }
      const route = wireModel(id, call.effort);
      // Under the catalog's name, which no price list prices: the calls count against the account's quota.
      return made(
        'gemini',
        GEMINI_BASE,
        {},
        antigravitySend(signIn, route, id),
        route,
        `antigravity-${route}`,
      );
    }
  }
}
