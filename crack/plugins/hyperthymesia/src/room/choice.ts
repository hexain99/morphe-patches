// Which rooms use this plugin: the stored opt-ins, kept in memory, where both memory plugins read
// them (api.ts). A room is opted in by its chat ID alone, so a new room, a fork too, starts off. An
// app without the lore injector uses everyRoomChoices instead, which leaves the stored opt-ins alone.
import { eq } from 'drizzle-orm/sql';
import type { MemoryPlugin, RoomChoice } from '../api.ts';
import { optIn } from '../schema.ts';
import type { Orm } from '../../../lib/database.ts';
import { errorMessage } from '../../../lib/util.ts';

export interface RoomChoices extends RoomChoice {
  /** True in an app without the lore injector, where every room uses this plugin and none can switch. */
  everyRoom: boolean;
  /** Stores the room's choice, then puts it in force. Rejects, with the choice as it was, when it cannot be stored. */
  set(chatId: string, plugin: MemoryPlugin): Promise<void>;
  /** Ends this plugin's part: every room is the lore injector's again, as in an app without this plugin. */
  stop(): void;
}

/** `ready` resolves once the database can be read. */
export function createRoomChoices(
  orm: Orm,
  ready: Promise<void>,
  warn: (message: string) => void,
): RoomChoices {
  /** The rooms that opted in, or null until they are read. */
  let optedIn: Set<string> | null = null;
  let stopped = false;
  /** How often each room's choice changed since the app started. */
  const generations = new Map<string, number>();
  const listeners = new Set<(chatId: string | null) => void>();

  function notify(chatId: string | null): void {
    listeners.forEach((listener) => {
      try {
        listener(chatId);
      } catch (error) {
        warn(`A room choice listener failed: ${errorMessage(error)}`);
      }
    });
  }

  const loaded = ready
    .then(() => orm.select({ chatId: optIn.chatId }).from(optIn))
    .then(
      (rows) => rows.map((row) => row.chatId),
      (error) => {
        // Without its database this plugin runs in no room, so none is taken from the lore injector.
        warn(`Cannot read which chats use this plugin, so none does: ${errorMessage(error)}`);
        return [];
      },
    )
    .then((chatIds) => {
      optedIn = new Set(chatIds);
      notify(null);
    });

  function owner(chatId: string): MemoryPlugin | undefined {
    if (stopped) return 'lore-injector';
    if (!optedIn) return undefined;
    return optedIn.has(chatId) ? 'hyperthymesia' : 'lore-injector';
  }

  const generation = (chatId: string) => generations.get(chatId) || 0;

  return {
    everyRoom: false,
    loaded,
    owner,
    claim(chatId, plugin) {
      if (owner(chatId) !== plugin) return () => false;
      const claimed = generation(chatId);
      return () => owner(chatId) === plugin && generation(chatId) === claimed;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async set(chatId, plugin) {
      await loaded;
      if (!optedIn || stopped || owner(chatId) === plugin) return;
      if (plugin === 'hyperthymesia')
        await orm.insert(optIn).values({ chatId }).onConflictDoNothing();
      else await orm.delete(optIn).where(eq(optIn.chatId, chatId));
      if (plugin === 'hyperthymesia') optedIn.add(chatId);
      else optedIn.delete(chatId);
      generations.set(chatId, generation(chatId) + 1);
      notify(chatId);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      const rooms = optedIn ? [...optedIn] : [];
      rooms.forEach((chatId) => {
        generations.set(chatId, generation(chatId) + 1);
        notify(chatId);
      });
    },
  };
}

/** The choice in an app without the lore injector: every room uses this plugin, and no stored opt-in is read or written. */
export function everyRoomChoices(): RoomChoices {
  let stopped = false;
  const owner = (): MemoryPlugin => (stopped ? 'lore-injector' : 'hyperthymesia');
  return {
    everyRoom: true,
    loaded: Promise.resolve(),
    owner,
    claim: (_chatId, plugin) => (owner() === plugin ? () => owner() === plugin : () => false),
    onChange: () => () => {},
    set: () => Promise.reject(new Error('An app without the lore injector has no choice to make')),
    stop() {
      stopped = true;
    },
  };
}
