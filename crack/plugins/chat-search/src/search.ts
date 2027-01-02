// Searching the stored messages. SQLite reads through all of them: its full-text indexes either
// cannot find words of two letters, which most Korean ones are, or make storing a message many times
// slower. On a phone with 60,000 messages a word that few have takes under two seconds, and a common
// one less, as the scan starts at the newest message and stops once it has enough.
import { and, desc, eq, sql } from 'drizzle-orm/sql';
import type { ChatKind } from '../../lib/chat-screen.ts';
import type { Orm } from '../../lib/database.ts';
import { chat, message } from './schema.ts';

/** How much of a message a result holds, in letters, and how much of it comes before the match. */
const SNIPPET = 200;
const SNIPPET_BEFORE = 30;

export interface Result {
  id: string;
  role: string;
  /** The message around its first match. */
  snippet: string;
  chatId: string;
  kind: ChatKind;
  workId: string;
  work: string;
  title: string;
}

/** The words of a query. A message matches when it has all of them, in any order. */
export const wordsOf = (query: string): Array<string> => query.split(/\s+/).filter(Boolean);

/** The newest messages with every word, newest first. Latin letters match in either case. */
export async function search(
  orm: Orm,
  account: string,
  words: ReadonlyArray<string>,
  limit: number,
): Promise<Array<Result>> {
  const matches = words.map(
    (word) =>
      sql`${message.text} like ${`%${word.replace(/[\\%_]/g, String.raw`\$&`)}%`} escape '\\'`,
  );
  const at = sql`instr(lower(${message.text}), lower(${words[0]}))`;
  return orm
    .select({
      id: message.id,
      role: message.role,
      snippet: sql<string>`iif(${at} > ${SNIPPET_BEFORE + 1}, '…', '') || substr(${message.text}, max(1, ${at} - ${SNIPPET_BEFORE}), ${SNIPPET})`,
      chatId: chat.id,
      kind: chat.kind,
      workId: chat.workId,
      work: chat.work,
      title: chat.title,
    })
    .from(message)
    // SQLite keeps a cross join's order: from the newest message on, until there are enough.
    .crossJoin(chat)
    .where(and(eq(chat.id, message.chatId), eq(chat.account, account), ...matches))
    .orderBy(desc(message.id), message.chatId)
    .limit(limit);
}

export interface Part {
  text: string;
  match: boolean;
}

/** A text cut at the words it has, which are matched as `search` does. */
export function partsOf(text: string, words: ReadonlyArray<string>): Array<Part> {
  // The longest first: of two words that start alike, the shorter would hide the other.
  const patterns = [...words]
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`));
  return text
    .split(new RegExp(`(${patterns.join('|')})`, 'gi'))
    .map((part, at) => ({ text: part, match: at % 2 === 1 }))
    .filter((part) => part.text);
}
