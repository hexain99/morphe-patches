// Encoders that run at a model provider instead of on the device, with the player's own AI
// connection: Gemini's embedding API with a Gemini API key, and the embeddings endpoint of an
// OpenAI-compatible server. A room that chose one sends its entries and its rested drafts there.
import type { Credential } from '../../../ai/src/credentials.ts';
import { timeoutSignal } from '../../../lib/timeout.ts';
import { isRecord } from '../../../lib/util.ts';

export interface CloudModel {
  provider: 'gemini' | 'openai';
  model: string;
  /** The length asked of the vectors, for a model that can give shorter ones. */
  dimensions?: number;
  /** Gemini's task type for each side, for a model that takes one in the request. */
  task?: { query: string; passage: string };
}

export type Side = 'query' | 'passage';

/**
 * Encodes texts with a provider, only on the connection with the ID the player chose for the
 * model. Rejects when none was chosen, it was removed, it lacks something, or the call fails.
 */
export interface CloudEncoder {
  /** Why the provider cannot be asked, or '' when the chosen connection to it is ready. */
  missing(model: CloudModel, credential?: string): string;
  embed(model: CloudModel, texts: readonly string[], side: Side, credential?: string): Promise<number[][]>;
}

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';
const TIMEOUT_MS = 20000;

const usable = (credential: Credential) => (credential.provider === 'openai' ? !!credential.baseUrl : !!credential.key);

function vectors(value: unknown, count: number): number[][] {
  if (!Array.isArray(value) || value.length !== count) throw new Error(`The provider gave ${Array.isArray(value) ? value.length : 'no'} vectors for ${count} texts`);
  return value.map((vector: unknown) => {
    if (!Array.isArray(vector) || !vector.length || vector.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error('The provider gave an unusable vector');
    return vector as number[];
  });
}

export function cloudEncoder(credentials: () => readonly Credential[], fetch: typeof globalThis.fetch): CloudEncoder {
  const connection = (model: CloudModel, id: string | undefined) => (id ? credentials().find((credential) => credential.provider === model.provider && credential.id === id) : undefined);

  async function post(url: string, headers: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: timeoutSignal(TIMEOUT_MS) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${response.status} ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : {};
  }

  return {
    missing(model, id) {
      const credential = connection(model, id);
      if (credential && usable(credential)) return '';
      if (credential) return model.provider === 'gemini' ? '고른 연결에 API 키가 없습니다.' : '고른 연결에 URL이 없습니다.';
      if (!credentials().some((each) => each.provider === model.provider && usable(each))) return model.provider === 'gemini' ? 'AI 설정에 API 키가 있는 Gemini 연결이 필요합니다.' : 'AI 설정에 URL이 있는 OpenAI 호환 연결이 필요합니다.';
      return id ? '고른 연결이 사라졌습니다. 다시 골라 주세요.' : '보낼 AI 연결을 아직 고르지 않았습니다.';
    },

    async embed(model, texts, side, id) {
      const credential = connection(model, id);
      if (!credential || !usable(credential)) throw new Error(`The chosen ${model.provider} connection is missing or unusable`);
      if (model.provider === 'gemini') {
        const requests = texts.map((text) => ({
          model: `models/${model.model}`,
          content: { parts: [{ text }] },
          ...(model.dimensions ? { outputDimensionality: model.dimensions } : {}),
          ...(model.task ? { taskType: model.task[side] } : {}),
        }));
        const json = await post(`${GEMINI}${model.model}:batchEmbedContents`, { 'x-goog-api-key': credential.key }, { requests });
        const embeddings = Array.isArray(json.embeddings) ? json.embeddings : [];
        return vectors(embeddings.map((each: unknown) => (isRecord(each) ? each.values : undefined)), texts.length);
      }
      const json = await post(
        `${credential.baseUrl.replace(/\/+$/, '').replace(/\/(chat\/completions|responses|embeddings)$/, '')}/embeddings`,
        credential.key ? { Authorization: `Bearer ${credential.key}` } : {},
        { model: model.model, input: texts, ...(model.dimensions ? { dimensions: model.dimensions } : {}) },
      );
      const data: unknown[] = Array.isArray(json.data) ? (json.data as unknown[]).slice() : [];
      data.sort((a: unknown, b: unknown) => (isRecord(a) && isRecord(b) ? Number(a.index) - Number(b.index) : 0));
      return vectors(data.map((each: unknown) => (isRecord(each) ? each.embedding : undefined)), texts.length);
    },
  };
}
