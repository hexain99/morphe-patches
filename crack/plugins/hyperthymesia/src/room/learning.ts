// Which rooms may have their completed turns read by a model, and the one of Palace's AI
// connections and model every such room asks: the stored choices, kept in memory. A room's
// permission is apart from its choice of plugin and from its permission to add reminders to
// messages, and a new room, a fork too, starts without it.
import { eq, inArray, sql } from 'drizzle-orm/sql';
import { learnConsent, setting } from '../schema.ts';
import type { Orm } from '../../../lib/database.ts';
import { errorMessage } from '../../../lib/util.ts';

/**
 * Whether a room learns turns as they settle or only when the player asks, how many of the newest
 * turns a run the player asks for leaves out, and how many settled turns an automatic request waits for.
 */
export interface RoomLearning {
  auto: boolean;
  holdBack: number;
  turns: number;
}

/** The AI connection every room learns with, by its ID, and the model's name, '' for the connection's default. */
export interface LearnModel {
  credential: string;
  model: string;
}

/** What a room learns with: its own choices and the model of every room. */
export type LearnChoice = RoomLearning & LearnModel;

const CREDENTIAL = 'learn.credential';
const MODEL = 'learn.model';

export interface Learning {
  /** Resolves once the stored choices are in memory. It never rejects: what cannot load counts as never given. */
  loaded: Promise<void>;
  /** What the room learns with, or undefined when it may not or no model was chosen, also while the choices still load. */
  of(chatId: string): LearnChoice | undefined;
  /** The room's own choices, or undefined when it may not learn. */
  room(chatId: string): RoomLearning | undefined;
  /** The model every room learns with, or undefined before one was chosen. */
  model(): LearnModel | undefined;
  /** Stores the room's permission, or with null takes it back, then puts it in force. Rejects, with it as it was, when it cannot be stored. */
  set(chatId: string, choice: RoomLearning | null): Promise<void>;
  /** Stores the model every room learns with, then puts it in force. Rejects, with it as it was, when it cannot be stored. */
  setModel(model: LearnModel): Promise<void>;
  /** Calls back with the room whose permission changed, and with null when the choices have loaded or the model changed. */
  onChange(listener: (chatId: string | null) => void): () => void;
}

/** `ready` resolves once the database can be read. */
export function createLearning(
  orm: Orm,
  ready: Promise<void>,
  warn: (message: string) => void,
): Learning {
  let rooms: Map<string, RoomLearning> | null = null;
  let chosen: LearnModel | undefined;
  const listeners = new Set<(chatId: string | null) => void>();
  const notify = (chatId: string | null) => listeners.forEach((listener) => listener(chatId));

  const loaded = ready
    .then(() =>
      Promise.all([
        orm.select().from(learnConsent),
        orm
          .select()
          .from(setting)
          .where(inArray(setting.name, [CREDENTIAL, MODEL])),
      ]),
    )
    .then(
      (read) => read,
      (error) => {
        warn(
          `Cannot read which chats allow a model to read their turns, so none does: ${errorMessage(error)}`,
        );
        return [[], []] as const;
      },
    )
    .then(([consents, settings]) => {
      rooms = new Map(
        consents.map((row) => [
          row.chatId,
          { auto: row.auto, holdBack: row.holdBack, turns: row.turns },
        ]),
      );
      const named = new Map(settings.map((row) => [row.name, row.value]));
      const credential = named.get(CREDENTIAL);
      chosen = credential ? { credential, model: named.get(MODEL) || '' } : undefined;
      notify(null);
    });

  return {
    loaded,
    of(chatId) {
      const room = rooms?.get(chatId);
      return room && chosen && { ...chosen, ...room };
    },
    room: (chatId) => rooms?.get(chatId),
    model: () => chosen,
    async set(chatId, choice) {
      await loaded;
      if (!rooms) return;
      if (choice) {
        const { auto, holdBack, turns } = choice;
        await orm
          .insert(learnConsent)
          .values({ chatId, auto, holdBack, turns })
          .onConflictDoUpdate({ target: learnConsent.chatId, set: { auto, holdBack, turns } });
        rooms.set(chatId, { auto, holdBack, turns });
      } else {
        await orm.delete(learnConsent).where(eq(learnConsent.chatId, chatId));
        rooms.delete(chatId);
      }
      notify(chatId);
    },
    async setModel({ credential, model }) {
      await loaded;
      await orm
        .insert(setting)
        .values([
          { name: CREDENTIAL, value: credential },
          { name: MODEL, value: model },
        ])
        .onConflictDoUpdate({ target: setting.name, set: { value: sql`excluded.value` } });
      chosen = { credential, model };
      notify(null);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
