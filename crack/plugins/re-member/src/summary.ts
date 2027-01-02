// What the summary model is given and what it answers: Crack's short-term, relationship, and goal
// cards, each rewritten in place. The rules a card must follow are the userscript's.
import { hasNote } from '../../lib/reply-notes.ts';
import type { MemoryItem, MemoryType } from './memory.ts';
import { storyCalendar } from './story-calendar.ts';
import type { LogLine } from './turns.ts';
import { isRecord, text } from '../../lib/util.ts';

export const CARD_TYPES = ['shortTerm', 'relationship', 'goal'] as const;
export type CardType = (typeof CARD_TYPES)[number];
export const CARD_NAMES: Record<CardType, string> = {
  shortTerm: '단기 기억',
  relationship: '관계도',
  goal: '목표',
};
const CODES: Record<CardType, string> = { shortTerm: 's', relationship: 'r', goal: 'g' };
export const BODY_LIMITS: Record<CardType, number> = {
  shortTerm: 300,
  relationship: 200,
  goal: 200,
};
export const TITLE_LIMIT = 20;

export interface Written {
  title: string;
  summary: string;
}

/** One of Crack's cards with what it is to read. */
export interface Card {
  type: CardType;
  /** What the model knows the card by, such as "s1". */
  key: string;
  id: string;
  before: Written;
  after: Written;
}

export type Memories = Record<CardType, ReadonlyArray<MemoryItem>>;

/**
 * The cards Crack's last update wrote, oldest first. It may have written none of one type. Throws when
 * it wrote none at all, or several goals, which the one goal of an answer cannot replace.
 */
export function cardsOf(memories: Memories): Array<Card> {
  const cards = CARD_TYPES.flatMap((type) => {
    const items = memories[type].filter((item) => item.generated && item.fresh);
    if (type === 'goal' && items.length > 1) {
      throw new Error('이번에 교체할 목표가 여러 개라 교체 대상을 구분할 수 없습니다.');
    }
    return items.reverse().map(({ id, title, summary }, at): Card => {
      const written = { title, summary };
      return { type, key: `${CODES[type]}${at + 1}`, id, before: written, after: written };
    });
  });
  if (!cards.length) {
    throw new Error('이번에 교체할 수 있는 카드가 없습니다.');
  }
  return cards;
}

export const countsOf = (cards: ReadonlyArray<Card>): string =>
  CARD_TYPES.map(
    (type) => `${CARD_NAMES[type]} ${cards.filter((card) => card.type === type).length}개`,
  ).join(' · ');

/**
 * What keeps a card from being stored, for the player and the model to read. How a card is to be
 * worded is for the instructions alone. A title left as it was may be longer than a new one.
 */
export function problemsOf({ type, before, after: { title, summary } }: Card): Array<string> {
  const problems: Array<string> = [];
  const check = (wrong: boolean, problem: string) => wrong && problems.push(problem);
  const newTitle = type !== 'goal' && title !== before.title ? title : '';
  check(type !== 'goal' && (!title || newTitle.length > TITLE_LIMIT), `제목 1~${TITLE_LIMIT}자`);
  check(!summary || summary.length > BODY_LIMITS[type], `본문 1~${BODY_LIMITS[type]}자`);
  const written = newTitle + summary;
  check(
    // eslint-disable-next-line no-control-regex
    hasNote(written) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(written),
    '주입 표식 또는 제어문자 제거',
  );
  return problems;
}

/** Each card that cannot be stored with its problems, for the player to read. */
export const flawsOf = (cards: ReadonlyArray<Card>): Array<string> =>
  cards
    .filter((card) => problemsOf(card).length)
    .map(
      (card) =>
        `${CARD_NAMES[card.type]} ${card.key.toUpperCase()} · ${problemsOf(card).join(' · ')}`,
    );

export interface Sources {
  logs: ReadonlyArray<LogLine>;
  storyTime: string;
  /** Every card of this update, of which the relationships are context for the others. */
  cards: ReadonlyArray<Card>;
  shortTerm: ReadonlyArray<Written>;
  longTerm: ReadonlyArray<Written>;
}

/** What is sent with the instructions: a request for `slots`, or with `correcting` for better versions of them. */
function requestOf(sources: Sources, slots: ReadonlyArray<Card>, correcting: boolean): string {
  const written = ({ title, summary }: Written) => ({ title, summary });
  const { storyTime } = sources;
  const calendar = storyCalendar(storyTime, sources.logs);
  return JSON.stringify({
    task: 'summary',
    pass: correcting ? 2 : 1,
    logs: sources.logs,
    slots: slots.map(({ key, type }) => ({
      key,
      type,
      titleLimit: type === 'goal' ? 0 : TITLE_LIMIT,
      bodyLimit: BODY_LIMITS[type],
    })),
    ...(slots.some(({ type }) => type === 'shortTerm')
      ? { storyTime, ...(calendar ? { storyCalendar: calendar } : null) }
      : null),
    ...(slots.some(({ type }) => type !== 'shortTerm')
      ? {
          memory: {
            relationships: sources.cards
              .filter(({ type }) => type === 'relationship')
              .map(({ key, before }) => ({ key, ...written(before) })),
            shortTerm: sources.shortTerm.map(written),
            longTerm: sources.longTerm.map(written),
          },
        }
      : null),
    ...(correcting
      ? {
          drafts: slots.map((card) => ({
            key: card.key,
            title: card.type === 'goal' ? '' : card.after.title,
            summary: card.after.summary,
            titleLength: card.type === 'goal' ? 0 : card.after.title.length,
            bodyLength: card.after.summary.length,
            fix: problemsOf(card),
          })),
        }
      : null),
  });
}

const MISSING = '응답에서 슬롯이 누락되거나 중복되어 저장하지 않았습니다.';
const inline = (value: unknown) => text(value).replace(/\s+/g, ' ').trim();

/** The answer's entries for the cards of one type, by key. Throws unless there is one for each and no other. */
function entriesOf(
  value: unknown,
  slots: ReadonlyArray<Card>,
): Map<unknown, Record<string, unknown>> {
  const given: unknown = value ?? [];
  const entries = new Map(
    (Array.isArray(given) ? given : []).filter(isRecord).map((entry) => [entry.key, entry]),
  );
  if (
    !Array.isArray(given) ||
    given.length !== slots.length ||
    !slots.every(({ key }) => entries.has(key))
  ) {
    throw new Error(MISSING);
  }
  return entries;
}

function relationshipOf(entry: Record<string, unknown>): Written {
  const name = inline(entry.name);
  const relation = inline(entry.relation);
  const title = name && relation ? `${name}(${relation})` : name || inline(entry.title);
  const { ties } = entry;
  if (!Array.isArray(ties)) {
    const summary = text(entry.summary).trim();
    if (!summary) {
      throw new Error('인물 관계 설명이 누락되어 저장하지 않았습니다.');
    }
    return { title, summary };
  }
  const told = ties.map((tie: unknown) =>
    isRecord(tie)
      ? [inline(tie.person), inline(tie.change)].filter(Boolean).join(' — ')
      : inline(tie),
  );
  return {
    title,
    summary: [inline(entry.profile), told.filter(Boolean).join(' / ')].filter(Boolean).join(' | '),
  };
}

function goalOf(issues: ReadonlyArray<unknown>, title: string): Written {
  const lines = issues.map((issue) => {
    if (!isRecord(issue)) {
      return inline(issue);
    }
    const now = [inline(issue.topic), inline(issue.state)].filter(Boolean).join(' · ');
    return [now, inline(issue.next)].filter(Boolean).join('→');
  });
  return { title, summary: lines.filter(Boolean).join(' / ') };
}

/** The slots as the model's answer has them. Throws when the answer does not hold exactly them. */
function readAnswer(answer: string, slots: ReadonlyArray<Card>): Array<Card> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      answer
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
  } catch {
    throw new Error('모델이 온전한 JSON을 반환하지 않아 저장하지 않았습니다.');
  }
  if (!isRecord(parsed)) {
    throw new Error(MISSING);
  }
  const ofType = (type: MemoryType) => slots.filter((card) => card.type === type);
  const events = entriesOf(parsed.cards, ofType('shortTerm'));
  const relationships = entriesOf(parsed.relationships, ofType('relationship'));
  const issues = Array.isArray(parsed.issues) ? parsed.issues : [];
  if (ofType('goal').length ? !issues.length : issues.length) {
    throw new Error(MISSING);
  }
  return slots.map((card) => {
    if (card.type === 'goal') {
      return { ...card, after: goalOf(issues, card.before.title) };
    }
    if (card.type === 'relationship') {
      return { ...card, after: relationshipOf(relationships.get(card.key) ?? {}) };
    }
    const event = events.get(card.key) ?? {};
    return {
      ...card,
      after: {
        title: text(event.title).trim(),
        // A player's older instructions may have the model mark a time it does not know.
        summary: text(event.summary)
          .trim()
          .replace(/^\[시점\s*확인\]\s*/, ''),
      },
    };
  });
}

/**
 * Has the model rewrite the cards, and once more those that cannot be stored. `ask` sends a request and
 * resolves to the answer's text; `correcting` is called before the second.
 */
export async function writeCards(
  sources: Sources,
  ask: (request: string) => Promise<string>,
  correcting: (count: number) => void,
): Promise<Array<Card>> {
  const drafts = readAnswer(await ask(requestOf(sources, sources.cards, false)), sources.cards);
  const flagged = drafts.filter((card) => problemsOf(card).length);
  if (!flagged.length) {
    return drafts;
  }
  correcting(flagged.length);
  let corrected: Array<Card> = [];
  try {
    corrected = readAnswer(await ask(requestOf(sources, flagged, true)), flagged);
  } catch {
    // The first answer stands, for the player to look over.
  }
  return drafts.map((draft) => corrected.find(({ key }) => key === draft.key) ?? draft);
}
