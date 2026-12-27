// What happens when the player sends a message in a chat that is switched on: the wiki of the
// chat's story is opened, the passages for the message are chosen (select.ts), and the chat's last
// reply holds them until the story answers (the chat plugin's `addToReplies`). Nothing here stops a message: when any
// of it fails, the message goes out without the wiki and the player is told.
import type { AbortSignalLike } from '@azure/abort-controller';
import { REPLY_LIMIT } from '../../chat/src/api.ts';
import type { Addition } from '../../chat/src/api.ts';
import { BASES, idOf, isMessagePage, payload } from '../../lib/crack-chat.ts';
import type { CrackRequest } from '../../lib/crack-chat.ts';
import { hasNote } from '../../lib/reply-notes.ts';
import { dataOf } from '../../lib/story-wiki.ts';
import { errorMessage } from '../../lib/util.ts';
import type { Library } from './library.ts';
import { historyOf, placeWhole, repliesOf, roomOf, toRow } from './replies.ts';
import type { Row } from './replies.ts';
import { choose, fullText, lettersOf, makeIndex, wrap } from './select.ts';
import type { Index, Selection } from './select.ts';
import { choiceOf, ruleOf, ruleProblem } from './settings.ts';
import type { Settings } from './settings.ts';
import type { Work } from './wiki.ts';

const PAGE = 20;
/** How many further pages are read for the latest messages at most. */
const MORE_PAGES = 3;

/** What went with the chat's last message. */
export interface Last extends Selection {
  text: string;
  bad: boolean;
}

export interface Injector {
  /** The story of the chat. Rejects when Crack does not say. */
  storyOf(chatId: string): Promise<string>;
  /** Puts the wiki for the message into the chat's replies. Never rejects. */
  prepare(
    draft: { chatId: string; text: string; chosen?: string },
    signal: AbortSignalLike,
  ): Promise<void>;
  /** What would go with a message now, and changes nothing. Rejects with a message for the player. */
  preview(chatId: string, message: string): Promise<Selection>;
  last(chatId: string): Last | undefined;
  onChange(listener: () => void): () => void;
}

export function createInjector(deps: {
  request: CrackRequest;
  library: Library;
  /** Adds the texts to the chat's replies until the story answers. */
  addToReplies(
    chatId: string,
    additions: ReadonlyArray<Addition>,
    signal: AbortSignalLike,
  ): Promise<void>;
  settings: () => Settings;
  /** Tells the player why a message went out without its wiki. */
  tell(message: string): void;
}): Injector {
  const { request, library } = deps;
  const stories = new Map<string, Promise<string>>();
  const last = new Map<string, Last>();
  const listeners = new Set<() => void>();
  /** The indexes of the wikis in use, with spoilers and without. */
  const indexes = new WeakMap<Work, { all?: Index; plain?: Index }>();

  function indexOf(work: Work, spoilers: boolean): Index {
    const made = indexes.get(work) ?? {};
    indexes.set(work, made);
    return spoilers
      ? (made.all ??= makeIndex(work, true))
      : (made.plain ??= makeIndex(work, false));
  }

  function storyOf(chatId: string): Promise<string> {
    const known = stories.get(chatId);
    if (known) {
      return known;
    }
    const asked = request('CrackGen', 'get', BASES.episode(chatId)).then((body) => {
      const story = idOf(dataOf(body)?.story);
      if (!story) {
        throw new Error('이 채팅의 작품을 찾지 못했습니다.');
      }
      return story;
    });
    stories.set(chatId, asked);
    asked.catch(() => stories.delete(chatId));
    return asked;
  }

  /** A page of the chat's messages, newest first, and what the next one is asked for with. */
  async function pageOf(chatId: string, cursor?: unknown) {
    const body = await request('CrackGen', 'get', `${BASES.episode(chatId)}/messages`, {
      limit: PAGE,
      sortOrder: 'desc',
      ...(cursor === undefined ? null : { cursor }),
    });
    const page = payload(body, isMessagePage);
    if (!page) {
      throw new Error('크랙이 대화를 알 수 없는 형식으로 보냈습니다.');
    }
    return {
      rows: page.messages.map(toRow).filter((row) => row !== null),
      cursor: page.nextCursor,
    };
  }

  /** What the chat's latest messages say, reading on while rerolled replies leave too few. */
  async function recentOf(
    chatId: string,
    first: Awaited<ReturnType<typeof pageOf>>,
    count: number,
    chosen?: string,
  ): Promise<Array<string>> {
    const rows = [...first.rows];
    let { cursor } = first;
    for (let more = 0; more < MORE_PAGES && cursor; more++) {
      if (historyOf(rows, count, chosen).length >= count) {
        break;
      }
      const page = await pageOf(chatId, cursor);
      rows.push(...page.rows);
      cursor = page.cursor;
    }
    return historyOf(rows, count, chosen);
  }

  const wholeOf = (work: Work, rule: string): Selection => ({
    extra: wrap(fullText(work), rule),
    chosen: [],
  });

  /** Adds the wiki. Resolves to what went, or to why nothing did. Rejects when something failed. */
  async function add(
    { chatId, text: message, chosen }: Parameters<Injector['prepare']>[0],
    signal: AbortSignalLike,
  ): Promise<Omit<Last, 'bad'>> {
    const nothing = (why: string) => ({ extra: '', chosen: [], text: why });
    const story = await storyOf(chatId);
    const work = await library.open(story);
    if (!work) {
      const { bad, note } = library.shelf(story);
      if (bad) {
        throw new Error(note);
      }
      return nothing('불러온 위키 없음');
    }
    const settings = deps.settings();
    const { mode, spoilers, spread } = choiceOf(settings, chatId);
    const rule = ruleOf(settings, story);
    const problem = ruleProblem(settings, story, mode);
    if (problem) {
      throw new Error(problem);
    }
    if (mode === 'full' && work.errors.length) {
      throw new Error('읽지 못한 문서가 있어 위키 전체를 넣지 않았습니다.');
    }
    const page = await pageOf(chatId);
    const replies = repliesOf(page.rows, chosen);
    if (!replies.length) {
      return nothing('위키를 넣을 수 있는 직전 답변 없음');
    }
    const [reply]: ReadonlyArray<Row> = replies;
    if (hasNote(reply.content)) {
      throw new Error('직전 답변에 이전 참고문이 남아 있습니다.');
    }
    let selection: Selection;
    let items: ReadonlyArray<Addition> | null;
    if (mode === 'full') {
      selection = wholeOf(work, rule);
      items = placeWhole(fullText(work), rule, replies, spread);
      if (!items) {
        throw new Error(
          spread
            ? '최근 답변들에 위키 전체를 넣을 공간이 부족합니다.'
            : '직전 답변에 위키 전체를 넣을 공간이 부족합니다.',
        );
      }
    } else {
      const index = indexOf(work, spoilers);
      const history = await recentOf(chatId, page, settings.recent, chosen);
      const pick = (budget: number) => choose(index, message, history, budget, rule);
      selection = pick(Math.min(settings.budget, roomOf(reply)));
      if (!selection.extra) {
        if (pick(REPLY_LIMIT).extra) {
          throw new Error('직전 답변에 위키를 넣을 공간이 부족합니다.');
        }
        return nothing('관련 대목 없음');
      }
      items = [{ messageId: reply.id, text: selection.extra.trim() }];
    }
    await deps.addToReplies(chatId, items, signal);
    const added = items.map((item) => item.text).join('');
    const count = selection.chosen.length ? `${selection.chosen.length}개 대목` : '전체';
    return { ...selection, text: `${count} · 답변 ${items.length}개에 ${lettersOf(added)} 추가` };
  }

  return {
    storyOf,
    async prepare(draft, signal) {
      let result: Last;
      try {
        result = { ...(await add(draft, signal)), bad: false };
      } catch (error) {
        const text = errorMessage(error);
        result = { extra: '', chosen: [], text, bad: true };
        deps.tell(text);
      }
      last.set(draft.chatId, result);
      listeners.forEach((listener) => listener());
    },
    async preview(chatId, message) {
      const story = await storyOf(chatId);
      const work = await library.open(story);
      if (!work) {
        throw new Error('먼저 위키를 불러와 주세요.');
      }
      const settings = deps.settings();
      const { mode, spoilers } = choiceOf(settings, chatId);
      const rule = ruleOf(settings, story);
      if (mode === 'full') {
        return wholeOf(work, rule);
      }
      const history = settings.recent
        ? await recentOf(chatId, await pageOf(chatId), settings.recent)
        : [];
      return choose(indexOf(work, spoilers), message, history, settings.budget, rule);
    },
    last: (chatId) => last.get(chatId),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
