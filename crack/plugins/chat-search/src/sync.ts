// Brings the stored messages in line with Crack's. A sync lists every chat, forgets those that are
// gone, and reads the ones that got a message since they were last read, several at a time.
//
// A chat is read newest first, down to the first page whose messages are all stored as they are:
// what is older has not changed since. Two things would escape that. The chat list does not say when a message
// was edited or deleted, so those changes are noted as Crack sends them (`changed`), and the next
// read goes back past them; one made on another device is found only on the pages a read gets
// anyway. And a reply can still be arriving while it is read, so a chat used just now counts as
// unread for the next sync too.
import { and, between, eq, gt, inArray, sql } from 'drizzle-orm/sql';
import { statusOf } from '../../lib/crack-chat.ts';
import type { Orm } from '../../lib/database.ts';
import { cursorTrail } from '../../lib/util.ts';
import type { ListedChat, ReadMessage, SearchApi } from './api.ts';
import { chat, message } from './schema.ts';

/** What Crack answers for a chat that it lists but does not open. */
const UNREADABLE = new Set([400, 403, 404]);
const PARALLEL_CHATS = 4;
/** After how many chats that failed to load a sync gives up: Crack cannot be reached. */
const MOST_FAILURES = 5;
/** How long after its last message a chat may still change by itself. */
const SETTLE_MS = 10 * 60 * 1000;
/** The most rows one statement writes, which keeps each call over the bridge small. */
const ROWS = 200;

type StoredChat = typeof chat.$inferSelect;

const chunks = <T>(rows: ReadonlyArray<T>): Array<Array<T>> =>
  Array.from({ length: Math.ceil(rows.length / ROWS) }, (_, at) =>
    rows.slice(at * ROWS, (at + 1) * ROWS),
  );

/** Notes that a stored message was edited or deleted, or may have been. */
export async function noteChange(orm: Orm, chatId: string, messageId: string): Promise<void> {
  await orm
    .update(chat)
    .set({
      changed: sql`min(coalesce(${chat.changed}, ${messageId}), ${messageId})`,
      changes: sql`${chat.changes} + 1`,
    })
    .where(eq(chat.id, chatId));
}

/** Stores the account's chats as they are listed, and answers those to read, last used first. */
async function storeChats(
  orm: Orm,
  account: string,
  listed: ReadonlyArray<ListedChat>,
): Promise<Array<StoredChat>> {
  const ids = new Set(listed.map(({ id }) => id));
  const stored = await orm.select({ id: chat.id }).from(chat).where(eq(chat.account, account));
  const gone = stored.map(({ id }) => id).filter((id) => !ids.has(id));
  const writes = [
    ...chunks(gone).flatMap((some) => [
      orm.delete(message).where(inArray(message.chatId, some)),
      orm.delete(chat).where(inArray(chat.id, some)),
    ]),
    ...chunks(listed).map((some) =>
      orm
        .insert(chat)
        .values(some.map((each) => ({ ...each, account })))
        .onConflictDoUpdate({
          target: chat.id,
          set: {
            account,
            workId: sql`excluded.work_id`,
            work: sql`excluded.work`,
            title: sql`excluded.title`,
            messagedAt: sql`excluded.messaged_at`,
          },
        }),
    ),
  ];
  if (writes.length) {
    const [first, ...rest] = writes;
    await orm.batch([first, ...rest]);
  }
  const chats = await orm.select().from(chat).where(eq(chat.account, account));
  return chats
    .filter(({ readAt, messagedAt, changed }) => readAt !== messagedAt || changed !== null)
    .sort((a, b) => (a.messagedAt < b.messagedAt ? 1 : -1));
}

async function readChat(
  api: SearchApi,
  orm: Orm,
  { id: chatId, kind, messagedAt, changed, changes }: StoredChat,
  isCurrent: () => boolean,
): Promise<void> {
  /**
   * Whether the page holds just what is stored from its oldest message to its newest, and is older
   * than every change.
   */
  async function isStored(page: ReadonlyArray<ReadMessage>): Promise<boolean> {
    if (!page.length || (changed !== null && page.some(({ id }) => id >= changed))) {
      return false;
    }
    const ids = page.map(({ id }) => id).sort();
    const rows = await orm
      .select({ id: message.id, text: message.text })
      .from(message)
      .where(and(eq(message.chatId, chatId), between(message.id, ids[0], ids[ids.length - 1])));
    const texts = new Map(rows.map(({ id, text }) => [id, text]));
    return rows.length === page.length && page.every(({ id, text }) => texts.get(id) === text);
  }

  const read = new Map<string, ReadMessage>();
  /** The stored messages up to this ID stay. */
  let kept = '';
  const follow = cursorTrail();
  let cursor: string | undefined;
  do {
    const page = await api.messages({ id: chatId, kind }, cursor);
    if (await isStored(page.messages)) {
      kept = page.messages.reduce((newest, { id }) => (id > newest ? id : newest), '');
      break;
    }
    page.messages.forEach((each) => read.set(each.id, each));
    ({ cursor } = page);
    if (cursor !== undefined) {
      follow(cursor);
    }
  } while (cursor !== undefined && isCurrent());
  if (!isCurrent()) {
    return;
  }

  const settled = Date.now() - Date.parse(messagedAt) > SETTLE_MS;
  await orm.batch([
    orm.delete(message).where(and(eq(message.chatId, chatId), gt(message.id, kept))),
    ...chunks([...read.values()]).map((some) =>
      orm
        .insert(message)
        .values(some.map((each) => ({ ...each, chatId })))
        .onConflictDoUpdate({
          target: [message.chatId, message.id],
          set: { text: sql`excluded.text` },
        }),
    ),
    orm
      .update(chat)
      .set({
        readAt: settled ? messagedAt : '',
        // A message that changed while the chat was read may have been read before it did.
        changed: sql`case when ${chat.changes} = ${changes} then null else ${chat.changed} end`,
      })
      .where(eq(chat.id, chatId)),
  ]);
}

/**
 * Syncs the account's chats. `progress` gets how many of the chats to read are done. Rejects when a
 * chat failed to load, once the others are read.
 */
export async function syncChats(
  api: SearchApi,
  orm: Orm,
  account: string,
  isCurrent: () => boolean,
  progress: (read: number, of: number) => void,
): Promise<void> {
  const listed = await api.chats();
  if ((await api.account()) !== account) {
    throw new Error('Another account signed in');
  }
  if (!isCurrent()) {
    return;
  }
  const chats = await storeChats(orm, account, listed);
  const errors: Array<unknown> = [];
  let next = 0;
  let read = 0;
  progress(read, chats.length);
  async function worker() {
    while (isCurrent() && errors.length < MOST_FAILURES && next < chats.length) {
      try {
        await readChat(api, orm, chats[next++], isCurrent);
      } catch (error) {
        if (!UNREADABLE.has(statusOf(error))) {
          errors.push(error);
        }
      }
      progress(++read, chats.length);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_CHATS }, worker));
  if (errors.length) {
    throw errors[0];
  }
}
