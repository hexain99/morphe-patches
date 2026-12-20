// What is kept in memory of each chat that uses this plugin, for its composer to read without
// waiting: the room's prepared view, the chat's newest messages, and Crack's own memory of the chat.
// All of it is read in the background, when the chat's composer shows, when a reply has finished,
// and when a rule or a pin changed, and never while a message is typed or sent. What was read for a
// room that has switched plugins since is thrown away.
import type { RoomChoice } from '../api.ts';
import type { ChatContext, NativeMemory, Turn } from '../compose/recall.ts';
import type { RoomView } from '../store/view.ts';
import { errorMessage } from '../../../lib/util.ts';

/** Crack's chat, as far as this plugin reads it. Both reject when Crack's API fails. */
export interface ChatReader {
  /** The chat's newest messages, oldest first. */
  recent(chatId: string, count: number): Promise<Turn[]>;
  memory(chatId: string): Promise<NativeMemory>;
}

export interface Sessions {
  view: (chatId: string) => RoomView | undefined;
  context: (chatId: string) => ChatContext;
  /** The chat's composer shows: reads what is not in memory yet. */
  open(chatId: string): void;
  /** A message went out, so the messages read are no longer the newest. */
  sent(chatId: string): void;
  /** A reply has finished. `summarized` says that Crack rewrote its memory of the chat with it. */
  replied(chatId: string, summarized: boolean): void;
  /** A rule or a pin changed: every view is prepared again. */
  changed(): void;
  /** Forgets the chat. */
  close(chatId: string): void;
  /** Calls back with the chat of which something new is in memory. Returns the undo. */
  onChange(listener: (chatId: string) => void): () => void;
}

export interface SessionDeps {
  choices: Pick<RoomChoice, 'claim'>;
  prepare(chatId: string): Promise<RoomView>;
  /** Without a reader nothing of the chat is read, and nothing counts as already said. */
  reader?: ChatReader;
  warn(message: string): void;
}

/** How many of the newest messages are kept: enough to hold the last exchange. */
const RECENT = 6;

interface Session {
  view?: RoomView;
  recent: readonly Turn[] | null;
  memory: NativeMemory | null;
  /** What is being read now, so it is not read twice at once. */
  reading: Set<'view' | 'recent' | 'memory'>;
}

export function createSessions(deps: SessionDeps): Sessions {
  const sessions = new Map<string, Session>();
  const listeners = new Set<(chatId: string) => void>();

  /** Reads one part for the chat and keeps it when the chat is still this plugin's and still open. */
  function read<T>(chatId: string, part: 'view' | 'recent' | 'memory', load: () => Promise<T>, keep: (session: Session, value: T) => void): void {
    const session = sessions.get(chatId);
    if (!session || session.reading.has(part)) return;
    const ours = deps.choices.claim(chatId, 'hyperthymesia');
    session.reading.add(part);
    load().then(
      (value) => {
        session.reading.delete(part);
        if (!ours() || sessions.get(chatId) !== session) return;
        keep(session, value);
        listeners.forEach((listener) => listener(chatId));
      },
      (error) => {
        session.reading.delete(part);
        deps.warn(`Cannot read the ${part} of a chat: ${errorMessage(error)}`);
      },
    );
  }

  const readView = (chatId: string) => read(chatId, 'view', () => deps.prepare(chatId), (session, view) => void (session.view = view));
  function readRecent(chatId: string): void {
    const { reader } = deps;
    if (reader) read(chatId, 'recent', () => reader.recent(chatId, RECENT), (session, recent) => void (session.recent = recent));
  }
  function readMemory(chatId: string): void {
    const { reader } = deps;
    if (reader) read(chatId, 'memory', () => reader.memory(chatId), (session, memory) => void (session.memory = memory));
  }

  return {
    view: (chatId) => sessions.get(chatId)?.view,
    context(chatId) {
      const session = sessions.get(chatId);
      return { recent: session?.recent ?? null, memory: session?.memory ?? null };
    },
    open(chatId) {
      let session = sessions.get(chatId);
      if (!session) {
        session = { recent: null, memory: null, reading: new Set() };
        sessions.set(chatId, session);
      }
      if (!session.view) readView(chatId);
      if (!session.recent) readRecent(chatId);
      if (!session.memory) readMemory(chatId);
    },
    sent(chatId) {
      const session = sessions.get(chatId);
      if (session) session.recent = null;
    },
    replied(chatId, summarized) {
      const session = sessions.get(chatId);
      if (!session) return;
      session.recent = null;
      readRecent(chatId);
      if (summarized) {
        session.memory = null;
        readMemory(chatId);
      }
    },
    changed() {
      sessions.forEach((_, chatId) => readView(chatId));
    },
    close(chatId) {
      sessions.delete(chatId);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
