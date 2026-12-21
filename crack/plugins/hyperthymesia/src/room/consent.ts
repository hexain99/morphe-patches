// Which rooms may add reminders to the messages they send: the stored permissions, kept in memory
// so a send reads them without waiting. It is apart from the room's choice of plugin: a room that
// opted in still sends every message as typed until its player also allows this, and a new room,
// a fork too, starts without it. The same store keeps which rooms turned reminders for rerolls off, and which let a
// decision model check linked reminders, which let it check finished replies, and
// which also recall by the story's last reply.
import { getTableName } from 'drizzle-orm';
import { eq } from 'drizzle-orm/sql';
import {
  inlineConsent,
  type recallCheck,
  type replyCheck,
  type replyRecall,
  type rerollOptOut,
} from '../schema.ts';
import type { Orm } from '../../../lib/database.ts';
import { errorMessage } from '../../../lib/util.ts';

export interface Consents {
  /** Resolves once the stored permissions are in memory. It never rejects: what cannot load counts as never given. */
  loaded: Promise<void>;
  /** Whether the room's messages may carry reminders. False while the permissions still load. */
  given(chatId: string): boolean;
  /** Stores the permission, then puts it in force. Rejects, with the permission as it was, when it cannot be stored. */
  set(chatId: string, given: boolean): Promise<void>;
  onChange(listener: () => void): () => void;
}

/** `ready` resolves once the database can be read. `table` holds the rooms that gave the permission. */
export function createConsents(
  orm: Orm,
  ready: Promise<void>,
  warn: (message: string) => void,
  table:
    | typeof inlineConsent
    | typeof rerollOptOut
    | typeof recallCheck
    | typeof replyCheck
    | typeof replyRecall = inlineConsent,
): Consents {
  let rooms: Set<string> | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  const loaded = ready
    .then(() => orm.select({ chatId: table.chatId }).from(table))
    .then(
      (rows) => rows.map((row) => row.chatId),
      (error) => {
        warn(`Cannot read the chats in ${getTableName(table)}, so none is: ${errorMessage(error)}`);
        return [];
      },
    )
    .then((chatIds) => {
      rooms = new Set(chatIds);
      notify();
    });

  return {
    loaded,
    given: (chatId) => rooms?.has(chatId) === true,
    async set(chatId, given) {
      await loaded;
      if (!rooms || rooms.has(chatId) === given) return;
      if (given) await orm.insert(table).values({ chatId }).onConflictDoNothing();
      else await orm.delete(table).where(eq(table.chatId, chatId));
      if (given) rooms.add(chatId);
      else rooms.delete(chatId);
      notify();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
