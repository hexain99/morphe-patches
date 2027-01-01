// Asking a text model to correct a reply that a decision model found contradicting memories. The
// model answers with the passages to replace, never with the reply, and may find that the story
// explains the difference. Only what passes the checks of passages.ts is used, all of it or nothing.
import type { Ai } from '../../../ai/src/api.ts';
import { statement } from '../compose/recall.ts';
import type { Turn } from '../compose/recall.ts';
import { parse } from '../learn/contract.ts';
import type { Criteria, PromptEdit } from '../prompts.ts';
import { featureRef } from '../room/destinations.ts';
import type { LearnModel } from '../room/learning.ts';
import { isRecord } from '../../../lib/util.ts';
import type { AbortSignalLike } from '@azure/abort-controller';
import type { Pair } from './candidates.ts';
import renderCorrection from './correct.hbs';
import { place } from './passages.ts';
import type { Change } from './passages.ts';

const TIMEOUT_MS = 60_000;

/** A memory a reply contradicts, with the sentence that does, when one is known. */
export type Conflict = Pick<Pair, 'entry' | 'passage'>;

export interface CorrectionInput {
  reply: string;
  conflicts: ReadonlyArray<Conflict>;
  /** The messages before the reply, oldest first. */
  recent: ReadonlyArray<Turn>;
}

/** What the model's answer changes in the reply, none when it finds no contradiction, or why the answer cannot be used. */
function readCorrection(
  answer: string,
  { reply, conflicts }: Pick<CorrectionInput, 'reply' | 'conflicts'>,
): ReadonlyArray<Change> | { error: string } {
  const data = parse(answer);
  if (!isRecord(data) || !Array.isArray(data.changes)) {
    return { error: 'the answer is not the JSON object asked for' };
  }
  const changes: Array<Change> = [];
  for (const each of data.changes as Array<unknown>) {
    const conflict = isRecord(each) ? conflicts[Number(each.memory) - 1] : undefined;
    if (
      !isRecord(each) ||
      !conflict ||
      typeof each.from !== 'string' ||
      typeof each.to !== 'string'
    ) {
      return { error: 'a change lacks its passage, its replacement, or a memory of the request' };
    }
    const { entry } = conflict;
    changes.push({
      from: each.from,
      to: each.to,
      title: entry.title,
      statement: statement(entry),
    });
  }
  if (!changes.length) {
    return changes;
  }
  const placed = place(reply, changes);
  return placed
    ? placed.map(({ from, to, title, statement }) => ({ from, to, title, statement }))
    : { error: 'a passage is not in the reply exactly once, overlaps another, or breaks a fence' };
}

export async function correct(
  ai: Pick<Ai, 'generate'>,
  choice: LearnModel,
  edit: PromptEdit,
  criteria: Criteria,
  input: CorrectionInput,
  signal: AbortSignalLike,
): Promise<ReadonlyArray<Change> | { error: string }> {
  const answer = await ai.generate(
    renderCorrection({
      ...edit,
      criteria,
      input: JSON.stringify({
        memories: input.conflicts.map(({ entry, passage }, index) => ({
          number: index + 1,
          memory: statement(entry),
          ...(passage ? { sentence: passage } : null),
        })),
        conversation: input.recent.map(({ role, content }) => ({ role, content })),
        reply: input.reply,
      }),
    }),
    {
      credential: choice.credential,
      ...(choice.model ? { model: choice.model } : null),
      reasoning: choice.reasoning,
      reasoningBudget: choice.reasoningBudget,
      signal,
      feature: featureRef('correct'),
      maxRetries: 1,
      timeoutMs: TIMEOUT_MS,
      responseMimeType: 'application/json',
    },
  );
  return answer.ok ? readCorrection(answer.value.text, input) : { error: answer.error.message };
}
