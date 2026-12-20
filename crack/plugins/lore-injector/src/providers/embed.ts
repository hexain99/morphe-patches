// Gemini embeddings, the vectors behind similarity search, and their storage per lore entry.
// Follows the userscript's embedTexts and core-embedding.js.
import pRetry from 'p-retry';
import { buildEmbeddingText, type EmbeddingField, EMBEDDING_SCHEMA_VERSION } from '../core/embedding-text.ts';
import { aiHelpers } from '../../../ai/src/api.ts';
import type { Credential } from '../../../ai/src/credentials.ts';
import { CORE_DEFAULTS, type Config } from '../defaults.ts';
import type { Database } from '../store/db.ts';
import type { EmbeddingRow, LoreEntry } from '../types.ts';
import { serial, simpleHash } from '../util.ts';
import { timedOut, timeoutSignal } from '../../../lib/timeout.ts';
import { errorMessage, isRecord, sleep } from '../../../lib/util.ts';
import type { CostContext, CostLog } from './cost.ts';

export interface EmbeddingOpts {
  key?: string;
  model?: string;
  dimensions?: number;
  taskType?: string;
  maxRetries?: number;
  timeoutMs?: number;
  costContext?: CostContext | null;
  /** Run now instead of after the calls already waiting. */
  skipEmbeddingQueue?: boolean;
  embeddingBatchSize?: number;
  embeddingBatchGapMs?: number;
}

/** Resolves to one unit-length vector per text. Rejects when the API fails. */
export type EmbedTexts = (texts: string[], opts?: EmbeddingOpts) => Promise<number[][]>;

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

/** Gemini's answer to an embedding call: one embedding, or one per text of a batch. */
interface EmbedResponse {
  embedding?: { values?: number[] };
  embeddings?: { values?: number[] }[];
}

/** Gemini Embedding 2 takes its task as a prefix on the text instead of a request field. */
const TASK_PREFIX: Partial<Record<string, (text: string) => string>> = {
  RETRIEVAL_QUERY: (text) => `task: search result | query: ${text}`,
  RETRIEVAL_DOCUMENT: (text) => `title: none | text: ${text}`,
};

export function normalizeVector(vector: number[]): number[] {
  let norm = 0;
  for (let i = 0; i < vector.length; i++) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm);
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

function assertVectors(vectors: unknown, expectedCount: number): asserts vectors is number[][] {
  if (!Array.isArray(vectors) || vectors.length !== expectedCount) throw new Error('임베딩 결과 수가 요청 수와 다릅니다.');
  if (vectors.some((vector) => !Array.isArray(vector) || !vector.length || vector.some((value: unknown) => !Number.isFinite(value)))) {
    throw new Error('임베딩 결과에 사용할 수 없는 벡터가 포함되어 있습니다.');
  }
}

/** Whether a failed embedding call is worth repeating later: rate limits, server errors, and network trouble. */
export function isTransientEmbeddingFailure(error: unknown): boolean {
  return timedOut(error) || /\b(?:408|409|425|429|5\d{2})\b|failed to fetch|networkerror|network request failed|load failed|fetch/i.test(errorMessage(error));
}

/** `backoffMs` is the wait before the first retry, which doubles with each one after it. */
export function createEmbedTexts(fetch: typeof globalThis.fetch, costs: CostLog, backoffMs = 1500): EmbedTexts {
  /** One embedding call at a time, at most one a second, to stay under the API's rate limit. */
  const queue = serial(1000);

  function fetchJson(url: string, key: string, body: unknown, errorPrefix: string, opts: EmbeddingOpts): Promise<EmbedResponse> {
    const request = async (): Promise<EmbedResponse> => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: timeoutSignal(opts.timeoutMs || 45000),
      });
      const text = await response.text();
      if (!response.ok) {
        throw Object.assign(new Error(`${errorPrefix}: ${response.status}${text ? ` ${text.slice(0, 300).replace(/\n/g, ' ')}` : ''}`), { status: response.status });
      }
      const parsed: unknown = JSON.parse(text);
      return isRecord(parsed) ? parsed : {};
    };
    return pRetry(request, {
      retries: Math.max(0, Math.min(5, Math.floor(opts.maxRetries ?? 4))),
      minTimeout: backoffMs,
      maxTimeout: 20 * backoffMs,
      randomize: true,
      shouldRetry: ({ error }) => isTransientEmbeddingFailure(error),
    });
  }

  async function embedNow(texts: string[], opts: EmbeddingOpts): Promise<number[][]> {
    const model = opts.model || CORE_DEFAULTS.embeddingModel;
    const dimensions = opts.dimensions || CORE_DEFAULTS.embeddingDimensions;
    const taskType = opts.taskType || CORE_DEFAULTS.embeddingTaskType;
    if (!opts.key) throw new Error('API 키 누락');
    const prefix = model === 'gemini-embedding-2' ? TASK_PREFIX[taskType] : undefined;
    const apiTexts = prefix ? texts.map(prefix) : texts;
    const takesTaskType = model.includes('embedding-001');
    const vectorOf = (embedding: { values?: number[] } | undefined) => normalizeVector(embedding?.values || []);
    let vectors: number[][];
    if (apiTexts.length === 1) {
      const body: Record<string, unknown> = { content: { parts: [{ text: apiTexts[0] }] }, output_dimensionality: dimensions };
      if (takesTaskType) body.taskType = taskType;
      const json = await fetchJson(`${GEMINI_BASE}${model}:embedContent`, opts.key, body, '임베딩 API 실패', opts);
      vectors = (json.embeddings || [json.embedding]).map(vectorOf);
    } else {
      const requests = apiTexts.map((text) => {
        const request: Record<string, unknown> = { model: `models/${model}`, content: { parts: [{ text }] }, outputDimensionality: dimensions };
        if (takesTaskType) request.taskType = taskType;
        return request;
      });
      const json = await fetchJson(`${GEMINI_BASE}${model}:batchEmbedContents`, opts.key, { requests }, '배치 임베딩 API 실패', opts);
      if (!json.embeddings) throw new Error('임베딩 결과가 없습니다.');
      vectors = json.embeddings.map(vectorOf);
    }
    try {
      const ctx = opts.costContext || { feature: 'embed', chatKey: 'global' };
      const inputChars = texts.reduce((sum, text) => sum + text.length, 0);
      costs.record({ chatKey: ctx.chatKey, feature: ctx.feature, model, inTok: Math.ceil(inputChars / 4), outTok: 0, estimated: true });
    } catch {
      // The cost log is not worth failing an embedding for.
    }
    assertVectors(vectors, texts.length);
    return vectors;
  }

  return (texts, opts = {}) => (opts.skipEmbeddingQueue ? embedNow(texts, opts) : queue(() => embedNow(texts, opts)));
}

/**
 * The embedding options the settings call for, with the key of the Gemini credential they choose
 * among the ai plugin's. The key is empty when there is none.
 */
export function buildEmbeddingOpts(config: Config, credentials: readonly Credential[], overrides: EmbeddingOpts = {}, costContext: CostContext | null = null): EmbeddingOpts {
  return {
    key: aiHelpers().chooseCredential(credentials, 'gemini', config.embeddingCredential)?.key ?? '',
    model: config.embeddingModel || 'gemini-embedding-001',
    costContext,
    ...overrides,
  };
}

// region Stored embeddings

type Field = EmbeddingField;
const FIELDS: Field[] = ['summary', 'condition'];

function documentTaskType(opts: EmbeddingOpts): string | undefined {
  return (opts.model || '').includes('embedding-001') ? 'RETRIEVAL_DOCUMENT' : opts.taskType;
}

function isFresh(existing: EmbeddingRow | undefined, entry: LoreEntry, text: string, model: string, taskType: string | undefined): boolean {
  if (!existing || !text) return false;
  const taskTypeMismatch = taskType != null && existing.taskType != null && existing.taskType !== taskType;
  return !(
    (existing.sourceHash || existing.hash) !== simpleHash(text) ||
    (existing.model && existing.model !== model) ||
    taskTypeMismatch ||
    existing.schemaVersion !== EMBEDDING_SCHEMA_VERSION ||
    existing.packName !== entry.packName
  );
}

function embeddingRow(entry: LoreEntry, field: Field, text: string, model: string, taskType: string | undefined, vector: number[], existing?: EmbeddingRow): Omit<EmbeddingRow, 'id'> & { id?: number } {
  return {
    id: existing?.id,
    entryId: entry.id,
    field,
    packName: entry.packName,
    entryUpdatedAt: entry.lastUpdated || entry.ts || 0,
    sourceHash: simpleHash(text),
    hash: simpleHash(text),
    schemaVersion: EMBEDDING_SCHEMA_VERSION,
    model,
    taskType,
    updatedAt: Date.now(),
    vector,
  };
}

function needsCondition(entry: LoreEntry): boolean {
  return (entry.type === 'promise' || entry.type === 'prom') && !!buildEmbeddingText(entry, 'condition');
}

const storedRow = (db: Database, entryId: number, field: Field) => db.embeddings.filter((row) => row.entryId === entryId && row.field === field)[0];

/** Removes vectors whose entry is gone, moved, or changed, or that another model made. Returns how many. */
export function cleanupStaleEmbeddings(db: Database, packName: string | null, model: string = CORE_DEFAULTS.embeddingModel): number {
  return db.embeddings.deleteWhere((row) => {
    const entry = db.entries.get(row.entryId);
    if (packName && (entry ? entry.packName : row.packName) !== packName) return false;
    return (
      !entry ||
      (!!row.packName && row.packName !== entry.packName) ||
      (row.sourceHash || row.hash) !== simpleHash(buildEmbeddingText(entry, row.field)) ||
      (!!model && !!row.model && row.model !== model)
    );
  });
}

export interface Embeddings {
  /** Makes one entry's vectors current. */
  ensure(entry: LoreEntry, opts: EmbeddingOpts): Promise<void>;
  /** Makes a pack's vectors current, in batches. Resolves to the number of entries embedded. */
  embedPack(packName: string, opts: EmbeddingOpts, onProgress?: (done: number, total: number) => void): Promise<number>;
}

export function createEmbeddings(db: Database, embedTexts: EmbedTexts, wait: (ms: number) => Promise<void> = sleep): Embeddings {
  async function ensure(entry: LoreEntry, opts: EmbeddingOpts): Promise<void> {
    const taskType = documentTaskType(opts);
    const model = opts.model || CORE_DEFAULTS.embeddingModel;
    for (const field of FIELDS) {
      if (field === 'condition' && !needsCondition(entry)) continue;
      const text = buildEmbeddingText(entry, field);
      if (!text) return;
      const existing = storedRow(db, entry.id, field);
      if (isFresh(existing, entry, text, model, taskType)) continue;
      const [vector] = await embedTexts([text], { ...opts, taskType, model });
      db.embeddings.put(embeddingRow(entry, field, text, model, taskType, vector, storedRow(db, entry.id, field)));
    }
  }

  return {
    ensure,
    async embedPack(packName, opts, onProgress) {
      const taskType = documentTaskType(opts);
      const model = opts.model || CORE_DEFAULTS.embeddingModel;
      const entries = db.entries.filter((entry) => entry.packName === packName);
      const pendingOf = (field: Field) =>
        entries.filter((entry) => {
          if (field === 'condition' && !needsCondition(entry)) return false;
          const text = buildEmbeddingText(entry, field);
          return !!text && !isFresh(storedRow(db, entry.id, field), entry, text, model, taskType);
        });
      const required = new Map<number, Set<Field>>();
      FIELDS.forEach((field) =>
        pendingOf(field).forEach((entry) => {
          const fields = required.get(entry.id) || new Set<Field>();
          fields.add(field);
          required.set(entry.id, fields);
        }),
      );
      const total = required.size;
      if (!total) {
        cleanupStaleEmbeddings(db, packName, model);
        onProgress?.(0, 0);
        return 0;
      }
      const completed = new Set<number>();
      const failed: { entry: LoreEntry; error: unknown }[] = [];
      const failedIds = new Set<number>();
      const markDone = (entry: LoreEntry, field: Field) => {
        const fields = required.get(entry.id);
        if (!fields) return;
        fields.delete(field);
        if (!fields.size) completed.add(entry.id);
        onProgress?.(completed.size, total);
      };
      const batchSize = Math.max(1, opts.embeddingBatchSize || 5);
      const batchGapMs = Math.max(0, opts.embeddingBatchGapMs ?? 1200);

      for (const field of FIELDS) {
        const pending = pendingOf(field).filter((entry) => !failedIds.has(entry.id));
        for (let i = 0; i < pending.length; i += batchSize) {
          const batch = pending.slice(i, i + batchSize);
          try {
            const texts = batch.map((entry) => buildEmbeddingText(entry, field));
            const vectors = await embedTexts(texts, { ...opts, taskType, model });
            batch.forEach((entry, index) => {
              db.embeddings.put(embeddingRow(entry, field, texts[index], model, taskType, vectors[index], storedRow(db, entry.id, field)));
              markDone(entry, field);
            });
          } catch (batchError) {
            // A rate limit or outage will fail every entry the same way, so stop instead of retrying each.
            if (isTransientEmbeddingFailure(batchError)) throw batchError;
            for (const entry of batch) {
              try {
                await ensure(entry, { ...opts, model });
                FIELDS.forEach((done) => markDone(entry, done));
              } catch (entryError) {
                failedIds.add(entry.id);
                failed.push({ entry, error: entryError });
              }
            }
          }
          if (batchGapMs > 0 && i + batchSize < pending.length) await wait(batchGapMs);
        }
      }
      if (failed.length) {
        const names = failed
          .slice(0, 3)
          .map((item) => item.entry.name || '이름 없는 로어')
          .join(', ');
        throw new Error(`검색 준비 실패: ${failed.length}개 항목 (${names}) / ${errorMessage(failed[0].error)}`);
      }
      cleanupStaleEmbeddings(db, packName, model);
      return completed.size;
    },
  };
}
