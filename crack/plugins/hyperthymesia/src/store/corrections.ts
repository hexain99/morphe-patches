// The replies the player had corrected to agree with the memories, with what they read before
// (schema.ts, `correction`): for the pill under such a reply and for putting the original back, also
// after a restart. What a record holds stands only for a reply that reads as it was corrected.
import { getTableColumns } from 'drizzle-orm';
import { and, eq } from 'drizzle-orm/sql';
import { place, replaced } from '../check/passages.ts';
import type { Change } from '../check/passages.ts';
import { correction } from '../schema.ts';
import { chunks } from './graph.ts';
import type { Orm } from '../../../lib/database.ts';
import { errorMessage, isRecord } from '../../../lib/util.ts';

export interface Correction {
  original: string;
  changes: ReadonlyArray<Change>;
  /** The original with the changes. */
  text: string;
}

export interface CorrectionLog {
  /** Keeps what the reply is corrected from and with, replacing what was kept of it. Resolves to the record once it is stored. */
  save(
    chatId: string,
    messageId: string,
    original: string,
    changes: ReadonlyArray<Change>,
  ): Promise<Correction>;
  /** The reply was restored, edited, or deleted. */
  forget(chatId: string, messageId: string): Promise<void>;
  /** Crack made the chat `branch` of the room, whose copied messages keep their IDs: it gets the room's records as they are now. */
  branched(chatId: string, branch: string): Promise<void>;
  /** Deletes the room's records. */
  clear(chatId: string): Promise<void>;
  /** The room's messages show: reads its records into memory, once. */
  open(chatId: string): void;
  /** The room's records by message ID, from memory: the same map until one changes. */
  of(chatId: string): ReadonlyMap<string, Correction>;
  onChange(listener: () => void): () => void;
}

const NONE: ReadonlyMap<string, Correction> = new Map();

function parseChanges(json: string): Array<Change> {
  const list: unknown = JSON.parse(json);
  return (Array.isArray(list) ? (list as Array<unknown>) : []).flatMap((each) =>
    isRecord(each)
      ? [
          {
            from: String(each.from),
            to: String(each.to),
            title: String(each.title),
            statement: String(each.statement),
          },
        ]
      : [],
  );
}

const correctionOf = (original: string, changes: ReadonlyArray<Change>): Correction | undefined => {
  const placed = place(original, changes);
  return placed && { original, changes, text: replaced(original, placed) };
};

/** `ready` resolves once the database can be used. */
export function createCorrectionLog(
  orm: Orm,
  ready: Promise<void>,
  warn: (message: string) => void,
): CorrectionLog {
  /** The rooms that were opened. */
  const rooms = new Map<string, ReadonlyMap<string, Correction>>();
  const listeners = new Set<() => void>();
  function put(chatId: string, records: ReadonlyMap<string, Correction>): void {
    rooms.set(chatId, records);
    listeners.forEach((listener) => listener());
  }

  async function read(chatId: string): Promise<Map<string, Correction>> {
    await ready;
    const rows = await orm.select().from(correction).where(eq(correction.chatId, chatId));
    return new Map(
      rows.flatMap(({ messageId, original, changes }): Array<[string, Correction]> => {
        const record = correctionOf(original, parseChanges(changes));
        return record ? [[messageId, record]] : [];
      }),
    );
  }

  /** Reads an opened room's records again after they changed. */
  async function reread(chatId: string): Promise<void> {
    if (rooms.has(chatId)) {
      put(chatId, await read(chatId));
    }
  }

  return {
    async save(chatId, messageId, original, changes) {
      const record = correctionOf(original, changes);
      if (!record) {
        throw new Error('The changes cannot be made in the reply');
      }
      await ready;
      const values = { original, changes: JSON.stringify(changes) };
      await orm
        .insert(correction)
        .values({ chatId, messageId, ...values })
        .onConflictDoUpdate({ target: [correction.chatId, correction.messageId], set: values });
      await reread(chatId);
      return record;
    },
    async forget(chatId, messageId) {
      await ready;
      await orm
        .delete(correction)
        .where(and(eq(correction.chatId, chatId), eq(correction.messageId, messageId)));
      await reread(chatId);
    },
    async branched(chatId, branch) {
      await ready;
      const copies = (await orm.select().from(correction).where(eq(correction.chatId, chatId))).map(
        (row) => ({ ...row, chatId: branch }),
      );
      for (const rows of chunks(copies, Object.keys(getTableColumns(correction)).length)) {
        await orm.insert(correction).values(rows).onConflictDoNothing();
      }
      await reread(branch);
    },
    async clear(chatId) {
      await ready;
      await orm.delete(correction).where(eq(correction.chatId, chatId));
      await reread(chatId);
    },
    open(chatId) {
      if (rooms.has(chatId)) {
        return;
      }
      rooms.set(chatId, NONE);
      reread(chatId).catch((error: unknown) => {
        rooms.delete(chatId);
        warn(`Cannot read which replies of a chat were corrected: ${errorMessage(error)}`);
      });
    },
    of: (chatId) => rooms.get(chatId) ?? NONE,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
