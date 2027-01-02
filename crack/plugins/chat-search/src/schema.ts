// The plugin's tables, from which migrations.mjs writes its migrations: the text of every message of
// each account's chats, as Crack last gave it.
import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { ChatKind } from '../../lib/chat-screen.ts';

/** A chat, as its account's list last had it, and how much of it is stored. */
export const chat = sqliteTable(
  'chat',
  {
    id: text('id').primaryKey(),
    account: text('account').notNull(),
    kind: text('kind').$type<ChatKind>().notNull(),
    /** The story or character. */
    workId: text('work_id').notNull(),
    work: text('work').notNull(),
    title: text('title').notNull(),
    /** When the chat last got a message. An edit or a deletion does not change it. */
    messagedAt: text('messaged_at').notNull(),
    /** What `messagedAt` was when the messages were read, or '' when they have to be read again. */
    readAt: text('read_at').notNull().default(''),
    /** The oldest message edited or deleted on this device since the messages were read. */
    changed: text('changed'),
    /** How many such changes there ever were. */
    changes: integer('changes').notNull().default(0),
  },
  (table) => [index('chat_account').on(table.account)],
);

/** A message with text. A branch's copies have the ID of the original, and can differ in text. */
export const message = sqliteTable(
  'message',
  {
    chatId: text('chat_id').notNull(),
    id: text('id').notNull(),
    role: text('role').notNull(),
    text: text('text').notNull(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.id] }), index('message_id').on(table.id)],
);
