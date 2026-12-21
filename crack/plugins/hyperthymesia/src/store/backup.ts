// Every room's memory as one file that only this plugin writes and reads: the memory graph's rows as
// stored, so a room comes back with its history, what it learned from which messages, and the
// collections it pins. The file is a line naming the format, then the rows' JSON gzipped as base64,
// since the device saves and opens files as text. With a password the gzipped JSON is an armored age
// file instead (age.ts). Importing gives each room and collection in the file the file's chain, and
// leaves the rest of the device's alone.
import { getTableColumns } from 'drizzle-orm';
import { inArray, sql } from 'drizzle-orm/sql';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  checkpoint,
  collection,
  cue,
  evidence,
  extractionWork,
  node,
  pin,
  revision,
  role,
  room,
  span,
} from '../schema.ts';
import { decrypt, encrypt, isAgeArmor } from '../../../lib/age.ts';
import { newId } from './graph.ts';
import type { Orm } from '../../../lib/database.ts';
import { isRecord } from '../../../lib/util.ts';
import { fromBytes, toBytes, type Binary } from '../../../lib/binary.ts';

export const MEMORY_FORMAT = 'hyperthymesia-memories';
const MEMORY_VERSION = 1;

/** In the order they are inserted, each after those its rows refer to. */
const TABLES = { checkpoint, node, collection, revision, role, span, evidence, cue, pin, room };
type Tables = typeof TABLES;

export interface MemoryFile {
  format: typeof MEMORY_FORMAT;
  version: number;
  exportedAt: number;
  tables: { [K in keyof Tables]: Tables[K]['$inferSelect'][] };
}

/** What packing a file takes of the device's binary methods. */
export type FileBinary = Pick<
  Binary,
  'utf8Encode' | 'utf8Decode' | 'gzip' | 'gunzip' | 'randomBytes'
>;

/** SQLite takes at most 999 parameters a statement on older Android. */
const PARAMETERS = 900;

export async function exportMemories(orm: Orm): Promise<MemoryFile> {
  const entries = await Promise.all(
    Object.entries(TABLES).map(
      async ([name, table]) => [name, await orm.select().from(table as SQLiteTable)] as const,
    ),
  );
  return {
    format: MEMORY_FORMAT,
    version: MEMORY_VERSION,
    exportedAt: Date.now(),
    tables: Object.fromEntries(entries) as MemoryFile['tables'],
  };
}

function rowsOf(name: string, table: SQLiteTable, raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) throw new Error(`기억 파일에 ${name} 목록이 없음`);
  const columns = Object.entries(getTableColumns(table));
  return raw.map((row) => {
    if (!isRecord(row)) throw new Error(`기억 파일의 ${name} 행이 잘못됨`);
    return Object.fromEntries(
      columns.map(([key, column]) => {
        const value = row[key] ?? null;
        const fits =
          value === null
            ? !column.notNull
            : column.dataType === 'number'
              ? Number.isSafeInteger(value)
              : column.dataType === 'boolean'
                ? typeof value === 'boolean'
                : typeof value === 'string';
        if (!fits) throw new Error(`기억 파일의 ${name}.${key} 값이 잘못됨`);
        return [key, value];
      }),
    );
  });
}

/** Whether the file's text is encrypted, and needs its password to be read. */
export const isEncrypted = isAgeArmor;

const passwordBytes = async (binary: FileBinary, password: string) =>
  toBytes(await binary.utf8Encode(password));

/** The file's text, encrypted to the password unless it is ''. */
export async function writeMemoryFile(
  binary: FileBinary,
  file: MemoryFile,
  password = '',
): Promise<string> {
  const packed = await binary.gzip(await binary.utf8Encode(JSON.stringify(file)));
  if (!password) return `${MEMORY_FORMAT}\n${packed}`;
  return encrypt(
    async (count) => toBytes(await binary.randomBytes(count)),
    await passwordBytes(binary, password),
    toBytes(packed),
  );
}

/** The memory file in a file's text, with the password it was encrypted to. Throws, with why for the player, for anything else. */
export async function readMemoryFile(
  binary: FileBinary,
  text: string,
  password = '',
): Promise<MemoryFile> {
  let packed: string;
  if (isAgeArmor(text)) {
    if (!password) throw new Error('암호화된 파일임. 비밀번호를 입력하고 다시 가져와 주세요');
    packed = fromBytes(await decrypt(await passwordBytes(binary, password), text));
  } else {
    const [format, rest] = text.trim().split(/\r?\n/);
    if (format !== MEMORY_FORMAT || !rest) throw new Error('Hyperthymesia 기억 파일이 아님');
    packed = rest.trim();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await binary.utf8Decode(await binary.gunzip(packed)));
  } catch {
    throw new Error('기억 파일이 손상됨');
  }
  if (!isRecord(raw) || raw.format !== MEMORY_FORMAT || !isRecord(raw.tables))
    throw new Error('Hyperthymesia 기억 파일이 아님');
  if (raw.version !== MEMORY_VERSION)
    throw new Error(`이 버전에서 읽을 수 없는 기억 파일 (버전 ${String(raw.version)})`);
  const tables = raw.tables;
  const read = Object.fromEntries(
    Object.entries(TABLES).map(([name, table]) => [
      name,
      rowsOf(name, table as SQLiteTable, tables[name]),
    ]),
  );
  return {
    format: MEMORY_FORMAT,
    version: MEMORY_VERSION,
    exportedAt: typeof raw.exportedAt === 'number' ? raw.exportedAt : 0,
    tables: read as MemoryFile['tables'],
  };
}

function chunks<T>(rows: readonly T[], columns: number): T[][] {
  const size = Math.max(1, Math.floor(PARAMETERS / columns));
  const out: T[][] = [];
  for (let at = 0; at < rows.length; at += size) out.push(rows.slice(at, at + size));
  return out;
}

const byId = <T extends { id: number }>(rows: readonly T[]) =>
  rows.slice().sort((a, b) => a.id - b.id);

/**
 * Adds the file's rows in one transaction, with checkpoint, revision, and excerpt IDs past every one
 * the device has used, so nothing that remembers an old ID meets a new row under it. A revision
 * with the text of one on the device gets that one's vectors. Each room and
 * collection in the file moves its head to the file's; a room's writers that read the old head fail.
 * Resolves to the rooms that changed.
 */
export function importMemories(orm: Orm, file: MemoryFile): Promise<string[]> {
  const t = file.tables;
  return orm.transaction(async (tx) => {
    const top = async (table: typeof checkpoint | typeof revision | typeof span) =>
      (await tx.select({ id: sql<number>`coalesce(max(${table.id}), 0)` }).from(table))[0].id;
    const [c, r, s] = [await top(checkpoint), await top(revision), await top(span)];
    const C = (id: number | null) => (id === null ? null : id + c);
    const R = (id: number | null) => (id === null ? null : id + r);
    const insert = async <T extends Record<string, unknown>>(
      table: SQLiteTable,
      rows: readonly T[],
      write: (chunk: T[]) => Promise<unknown>,
    ) => {
      for (const chunk of chunks(rows, Object.keys(getTableColumns(table)).length))
        await write(chunk);
    };

    await insert(
      checkpoint,
      byId(t.checkpoint).map((row) => ({
        ...row,
        id: row.id + c,
        parentId: C(row.parentId),
        rewoundFrom: C(row.rewoundFrom),
      })),
      (rows) => tx.insert(checkpoint).values(rows),
    );
    await insert(node, t.node, (rows) => tx.insert(node).values(rows).onConflictDoNothing());
    await insert(
      collection,
      t.collection.map((row) => ({ ...row, head: row.head + c })),
      (rows) =>
        tx
          .insert(collection)
          .values(rows)
          .onConflictDoUpdate({
            target: collection.id,
            set: { title: sql`excluded.title`, head: sql`excluded.head` },
          }),
    );
    await insert(
      revision,
      byId(t.revision).map((row) => ({
        ...row,
        id: row.id + r,
        checkpointId: row.checkpointId + c,
      })),
      (rows) => tx.insert(revision).values(rows),
    );
    await insert(
      role,
      t.role.map((row) => ({ ...row, rev: row.rev + r, exactRev: R(row.exactRev) })),
      (rows) => tx.insert(role).values(rows),
    );
    await insert(
      span,
      t.span.map((row) => ({ ...row, id: row.id + s, checkpointId: row.checkpointId + c })),
      (rows) => tx.insert(span).values(rows),
    );
    await insert(
      evidence,
      t.evidence.map((row) => ({ rev: row.rev + r, spanId: row.spanId + s })),
      (rows) => tx.insert(evidence).values(rows),
    );
    await insert(
      cue,
      t.cue.map((row) => ({ ...row, rev: row.rev + r })),
      (rows) => tx.insert(cue).values(rows),
    );
    await insert(
      pin,
      t.pin.map((row) => ({ ...row, checkpointId: row.checkpointId + c, release: C(row.release) })),
      (rows) => tx.insert(pin).values(rows),
    );
    await insert(
      room,
      t.room.map((row) => ({ chatId: row.chatId, head: row.head + c, historyRev: newId() })),
      (rows) =>
        tx
          .insert(room)
          .values(rows)
          .onConflictDoUpdate({
            target: room.chatId,
            set: { head: sql`excluded.head`, historyRev: sql`excluded.history_rev` },
          }),
    );
    // An imported revision that says what one on the device says shares its vectors, so nothing is
    // encoded again once the chain the file replaced is deleted (sweep.ts). The text that is encoded
    // is made of the title and body alone (embed/packs.ts).
    await tx.run(
      sql`INSERT INTO vector_ref (space, rev, digest) SELECT DISTINCT f.space, n.id, f.digest FROM revision n JOIN revision o ON o.title = n.title AND o.body = n.body AND o.id <= ${r} JOIN vector_ref f ON f.rev = o.id WHERE n.id > ${r} ON CONFLICT DO NOTHING`,
    );
    const rooms = t.room.map((row) => row.chatId);
    for (const chunk of chunks(rooms, 1))
      await tx
        .update(extractionWork)
        .set({ ticket: null, batchKey: null })
        .where(inArray(extractionWork.chatId, chunk));
    return rooms;
  });
}
