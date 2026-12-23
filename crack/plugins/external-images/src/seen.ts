// Which images a room has shown: the addresses in its chat's stored messages, read with Crack's own
// API client from every page of the chat's messages, newest first, as the lore injector reads them:
// GET /v3/chats/<chatId>/messages for a story chat and /character-chats/<chatId>/messages for a
// character chat. The first read of a room goes back to the chat's start; a later one stops at the
// newest message the read before it saw, which it reads again, since that reply may have been
// still arriving then.
//
// A story opened from its own page has shown what any of its chats has. GET /v3/chats lists the
// account's story chats, those in folders too, 40 to a page at most, and takes no story to filter
// by, so every page is read, once per visit from the page.
import type { ScreenChat } from '../../lib/chat-screen.ts';
import { cursorTrail, isRecord } from '../../lib/util.ts';
import type { CrackRequest } from '../../lib/crack-chat.ts';
import { urlsIn } from './comments.ts';
import type { GalleryRoom, StoryRoom } from './store.ts';

/** Whether the room has shown the image at an address. */
export type Shown = (url: string) => boolean;

export interface Seen {
  /** Rejects when Crack's API fails or answers a page this cannot read: a missing page is never an image unseen. */
  read(room: GalleryRoom): Promise<Shown>;
}

const MESSAGES = { name: 'messages', limit: 20 };
const CHATS = { name: 'chats', limit: 40 };
const BASES: Record<ScreenChat['kind'], (chatId: string) => string> = {
  episode: (chatId) => `/v3/chats/${chatId}`,
  character: (chatId) => `/character-chats/${chatId}`,
};

/** An address the same whether a message wrote it percent-encoded or not. */
function keyOf(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/** A page of a list Crack answers under `name`, however deep in {result, data}. */
function pageOf(body: unknown, name: string): { rows: Array<unknown>; nextCursor: unknown } | null {
  let value = body;
  for (let depth = 0; depth < 3 && isRecord(value); depth++) {
    const rows = value[name];
    if (Array.isArray(rows)) {
      return { rows, nextCursor: value.nextCursor };
    }
    value = value.data;
  }
  return null;
}

const idOf = (row: Record<string, unknown>) =>
  typeof row._id === 'string' || typeof row._id === 'number' ? String(row._id) : '';

export function createSeen(request: CrackRequest): Seen {
  const chats = new Map<string, { urls: Set<string>; newest: string }>();
  const reading = new Map<string, Promise<Set<string>>>();
  const storyChats = new WeakMap<StoryRoom, Promise<Array<ScreenChat>>>();

  /** Visits the rows of a list, page by page, until `visit` returns true. */
  async function eachRow(
    path: string,
    list: { name: string; limit: number },
    params: Record<string, unknown>,
    visit: (row: Record<string, unknown>) => boolean,
  ): Promise<void> {
    const follow = cursorTrail();
    let cursor: unknown;
    for (;;) {
      const page = pageOf(
        await request('CrackGen', 'get', path, {
          ...params,
          limit: list.limit,
          ...(cursor === undefined ? null : { cursor }),
        }),
        list.name,
      );
      if (!page) {
        throw new Error('크랙이 채팅 기록을 알 수 없는 형식으로 보냈습니다.');
      }
      if (page.rows.filter(isRecord).some(visit) || !page.nextCursor) {
        return;
      }
      follow(page.nextCursor);
      cursor = page.nextCursor;
    }
  }

  async function readChat(chat: ScreenChat): Promise<Set<string>> {
    const before = chats.get(chat.chatId);
    const urls = new Set(before?.urls);
    let newest = '';
    await eachRow(
      `${BASES[chat.kind](chat.chatId)}/messages`,
      MESSAGES,
      { sortOrder: 'desc' },
      (message) => {
        const id = idOf(message);
        newest ||= id;
        if (typeof message.content === 'string') {
          for (const url of urlsIn(message.content)) {
            urls.add(keyOf(url));
          }
        }
        return before !== undefined && id === before.newest;
      },
    );
    chats.set(chat.chatId, { urls, newest: newest || before?.newest || '' });
    return urls;
  }

  function urlsOf(chat: ScreenChat): Promise<Set<string>> {
    let urls = reading.get(chat.chatId);
    if (!urls) {
      urls = readChat(chat).finally(() => reading.delete(chat.chatId));
      reading.set(chat.chatId, urls);
    }
    return urls;
  }

  async function listChats(storyId: string): Promise<Array<ScreenChat>> {
    const found: Array<ScreenChat> = [];
    await eachRow('/v3/chats', CHATS, {}, (chat) => {
      if (isRecord(chat.story) && chat.story._id === storyId) {
        found.push({ kind: 'episode', chatId: idOf(chat), storyId });
      }
      return false;
    });
    return found;
  }

  function chatsOf(story: StoryRoom): Promise<Array<ScreenChat>> {
    let list = storyChats.get(story);
    if (!list) {
      list = listChats(story.storyId);
      storyChats.set(story, list);
      list.catch(() => storyChats.delete(story));
    }
    return list;
  }

  return {
    async read(room) {
      const from = 'played' in room ? await chatsOf(room) : [room];
      const shown = await Promise.all(from.map(urlsOf));
      return (url) => shown.some((urls) => urls.has(keyOf(url)));
    },
  };
}
