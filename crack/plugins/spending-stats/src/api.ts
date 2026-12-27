// What the plugin reads with Crack's API client: the account, its balance, its usage and payment
// history, the chat modes with their prices, and its story chats with their messages.
import type { CrackRequest } from '../../lib/crack-chat.ts';
import { requestUsagePage, startedAt } from '../../lib/usage-history.ts';
import { isRecord, text as textOf } from '../../lib/util.ts';
import type { Charge, Mode, Reply } from './breakdown.ts';
import type { Balance, FreeLoss, Grant } from './expiring.ts';

/** The most rows a page of the payments, the chats, or a chat's messages may have. */
export const PAGE_SIZE = 20;

export interface HistoryRow extends Charge {
  /** "chat" for a reply. */
  kind: string;
}

export interface Payment {
  at: number;
  /** In won. */
  total: number;
  /** Crack's, such as "possibleRefund". */
  status: string;
}

export interface StoryChat {
  id: string;
  storyId: string;
  /** The story's name, which its charges have as their title. */
  story: string;
  messagedAt: string;
  pinned: boolean;
}

export interface StoredReply extends Reply {
  id: string;
}

export interface MessagePage {
  newest: number | undefined;
  oldest: number;
  replies: Array<StoredReply>;
  cursor: string | null;
}

/** Crack wraps an answer as {result, data}, which its client may already have unwrapped. */
function dataOf(body: unknown): unknown {
  return isRecord(body) && 'result' in body && 'data' in body ? body.data : body;
}

function listOf(body: unknown, name?: string): Array<Record<string, unknown>> {
  const data = dataOf(body);
  const list = name === undefined ? data : isRecord(data) ? data[name] : undefined;
  if (!Array.isArray(list)) {
    throw new Error(`Unknown answer from Crack${name ? ` without ${name}` : ''}`);
  }
  return list.filter(isRecord);
}

function cursorOf(body: unknown): string | null {
  const data = dataOf(body);
  return isRecord(data) && typeof data.nextCursor === 'string' && data.nextCursor
    ? data.nextCursor
    : null;
}

const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0);

function timeOf(value: unknown): number {
  const time = Date.parse(textOf(value));
  if (Number.isNaN(time)) {
    throw new Error('Unknown date from Crack');
  }
  return time;
}

/** The number a charge's additional info of a type starts with, such as 7 of "7%", or 0. */
function infoOf(row: Record<string, unknown>, type: string): number {
  const infos: Array<unknown> = Array.isArray(row.usageAdditionalInfos)
    ? row.usageAdditionalInfos
    : [];
  const info = infos.find((each) => isRecord(each) && each.type === type);
  return (isRecord(info) && Number.parseInt(textOf(info.body), 10)) || 0;
}

/** The crackers of a row of the usage history. */
function crackersOf(row: Record<string, unknown>, name: 'total' | 'free'): number {
  return isRecord(row.balance) ? numberOf(row.balance[name]) : 0;
}

/** When a stored message was started, or NaN for an ID that does not say. */
function startOf(id: string): number {
  return startedAt(id) ?? Number.NaN;
}

function toMode(model: Record<string, unknown>): Mode {
  const { crackerEvent: event, maxOutput } = model;
  return {
    id: textOf(model._id),
    name: textOf(model.name),
    price: numberOf(model.crackerQuantity),
    stepPrice: isRecord(maxOutput) ? numberOf(maxOutput.crackerPer100Token) : 0,
    sale:
      isRecord(event) && typeof event.discountedCrackerQuantity === 'number'
        ? {
            from: timeOf(event.startDate),
            until: timeOf(event.endDate),
            price: event.discountedCrackerQuantity,
          }
        : undefined,
  };
}

export type SpendingApi = ReturnType<typeof spendingApi>;

export function spendingApi(request: CrackRequest) {
  const freeLosses = async (type: 'consumed' | 'expired', page: number): Promise<Array<FreeLoss>> =>
    listOf(await requestUsagePage(request, page, type)).map((row) => ({
      at: timeOf(row.date),
      total: crackersOf(row, 'free'),
    }));

  return {
    async account(): Promise<string> {
      const profile = dataOf(await request('Crack', 'get', '/profiles'));
      if (!isRecord(profile) || typeof profile._id !== 'string') {
        throw new Error('Crack gave no profile');
      }
      return profile._id;
    },

    /** A page of what the account spent, from 1, newest first. A page past the end is empty. */
    async history(page: number): Promise<Array<HistoryRow>> {
      return listOf(await requestUsagePage(request, page)).map((row) => ({
        at: timeOf(row.date),
        kind: textOf(row.kind),
        title: textOf(row.title),
        total: crackersOf(row, 'total'),
        thinking: infoOf(row, 'thinking'),
        wiki: infoOf(row, 'wiki'),
      }));
    },

    async balance(): Promise<Balance> {
      const [all, parts] = (
        await Promise.all([
          request('CrackCash', 'get', '/cash'),
          request('CrackCash', 'get', '/cash/balance'),
        ])
      ).map(dataOf);
      if (!isRecord(all) || typeof all.quantity !== 'number' || !isRecord(parts)) {
        throw new Error('Crack gave no balance');
      }
      // It leaves the free ones out of the parts.
      const paid = numberOf(parts.paid);
      return { free: all.quantity - paid, paid };
    },

    /** A page of what the account received, from 1, newest first. */
    async grants(page: number): Promise<Array<Grant>> {
      return listOf(await requestUsagePage(request, page, 'rewarded')).map((row) => ({
        at: timeOf(row.date),
        until: timeOf(row.expiredAt),
        title: textOf(row.title),
        // Its parts are 0 for some kinds.
        total: crackersOf(row, 'total'),
        paid: row.consumedType === 'paid',
      }));
    },

    /** Pages of the free crackers that each charge took, and of those that expired. */
    freeSpent: (page: number) => freeLosses('consumed', page),
    expired: (page: number) => freeLosses('expired', page),

    /** A page of the payments, from 1, newest first, with those that failed or were refunded. */
    async payments(page: number): Promise<Array<Payment>> {
      const params = { limit: PAGE_SIZE, page, type: 'all' };
      const body = await request('CrackCash', 'get', '/cash/payment-history', params);
      return listOf(body, 'histories').map((row) => ({
        at: timeOf(row.paymentDate),
        // "46,000원"
        total: Number(textOf(row.price).replace(/\D/g, '')),
        status: textOf(row.status),
      }));
    },

    /** The story chat modes, those no longer offered too. */
    async modes(): Promise<Array<Mode>> {
      const body = await request('CrackGen', 'get', '/v3/chat-models', { serviceType: 'story' });
      return listOf(body, 'models').map(toMode);
    },

    /** What an extended user note adds to each reply. */
    async notePrice(): Promise<number> {
      const costs = dataOf(await request('Crack', 'get', '/cash/costs'));
      const note = isRecord(costs) ? costs.userNoteExtension : undefined;
      if (!isRecord(note) || typeof note.cost !== 'number') {
        throw new Error('Crack gave no price for user notes');
      }
      return note.cost;
    },

    /** A page of the story chats: the pinned ones, then the others, last used first. */
    async chats(
      cursor: string | null,
    ): Promise<{ chats: Array<StoryChat>; cursor: string | null }> {
      const params = { limit: PAGE_SIZE, ...(cursor === null ? null : { cursor }) };
      const body = await request('CrackGen', 'get', '/v3/chats', params);
      return {
        chats: listOf(body, 'chats').map((chat) => {
          const story = isRecord(chat.story) ? chat.story : {};
          return {
            id: textOf(chat._id),
            storyId: textOf(story._id),
            story: textOf(story.name),
            messagedAt: textOf(chat.messagedAt),
            pinned: !!chat.pinnedAt,
          };
        }),
        cursor: cursorOf(body),
      };
    },

    /** A page of a chat's messages, newest first. */
    async messages(chatId: string, cursor: string | null): Promise<MessagePage> {
      const params = {
        limit: PAGE_SIZE,
        sortOrder: 'desc',
        ...(cursor === null ? null : { cursor }),
      };
      const body = await request('CrackGen', 'get', `/v3/chats/${chatId}/messages`, params);
      const messages = listOf(body, 'messages');
      return {
        newest: messages.length ? startOf(textOf(messages[0]._id)) : undefined,
        oldest: messages.length ? startOf(textOf(messages[messages.length - 1]._id)) : 0,
        replies: messages
          .filter(({ role, chatModelId }) => role === 'assistant' && textOf(chatModelId))
          .map((message) => ({
            id: textOf(message._id),
            start: startOf(textOf(message._id)),
            modeId: textOf(message.chatModelId),
          })),
        cursor: cursorOf(body),
      };
    },
  };
}
