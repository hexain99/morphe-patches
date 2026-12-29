// How the characters who are in the scene speak to each other goes with a message in a space of its
// own, apart from what the draft recalls and from the standing list. Crack's model forgets how someone
// spoke once they left the story for a while, so it is needed whenever they are there, whatever the
// message says, and it is no use while they are away.
//
// When all of it fits in the space, all of it goes and nothing is asked. Otherwise a decision model
// tells who is in the scene: once a reply is there, by the chat's newest messages, and again with the
// draft once it rests, for those the reply left away, since the player may bring them back. All that
// is of the scene goes, also beyond the space, and what is left of the space takes the others.
//
// Nothing waits for an answer. Until it is there, and when it fails, what fits goes. An answer belongs
// to the reply and the draft it was asked about, as they read.
import type { AbortSignalLike } from '@azure/abort-controller';
import type { NoulQuestion } from '../../../ai/src/api.ts';
import type { Entry, RoomView } from '../store/view.ts';
import { size } from './preview.ts';
import { statement } from './recall.ts';
import type { Turn } from './recall.ts';
import renderQuestion from './speech.hbs';
import { askScene, repliesOf } from './standing.ts';
import type { StandingDeps } from './standing.ts';

/** The probability from which two characters count as in the scene. */
const PRESENT = 0.5;
const TIMEOUT_MS = 15_000;
/** How long a draft rests, after the composer took it as settled, before it is asked about. */
const REST_MS = 600;

const question = (entry: Entry): NoulQuestion => ({
  instructions: renderQuestion({ memory: statement(entry) }),
  criteria: {
    true: 'Both the one who speaks and the one spoken to are in the current scene, also when the chat does not name them, or the next reply is about to bring them together.',
    false: 'One of the two is absent, and nothing in the chat brings them into the next reply.',
  },
});

/** How the room's characters speak to each other, as it goes with one message. */
export interface Speaking {
  /** Of those in the scene, surest first: all of it goes. */
  present: ReadonlyArray<Entry>;
  /** Of the others, which get what is left of the space. */
  others: ReadonlyArray<Entry>;
}

export interface SpeechScenes {
  /** Something of the chat is newly in memory: asks who is in the scene after its newest reply, unless it was asked. */
  read(chatId: string, view: RoomView, recent: ReadonlyArray<Turn>): void;
  /** The draft after `recent` settled: asks, once it has rested, whom it brings into the scene. An empty one cancels that. */
  typed(chatId: string, view: RoomView, recent: ReadonlyArray<Turn> | null, draft: string): void;
  /** What goes with `text` after `recent`, or after the reply last read while the messages are not known. */
  of(chatId: string, view: RoomView, recent: ReadonlyArray<Turn> | null, text: string): Speaking;
  /** Forgets the answers of the chat, or with null of every chat, and cancels its requests. */
  close(chatId: string | null): void;
  /** Calls back with the chat whose scene an answer told. */
  onChange(listener: (chatId: string) => void): () => void;
}

export interface SpeechDeps extends Omit<StandingDeps, 'prompt'> {
  /** Runs `run` after `ms`. Returns the undo. */
  later(run: () => void, ms: number): () => void;
}

/** One request, with the scene and the revisions it is about. */
interface Asking {
  scene: string;
  revisions: ReadonlySet<number>;
  cancel(): void;
}

interface Room {
  /** For each scene, a reply with the draft after it or none, how probably each entry is of it, by revision. */
  scenes: Map<string, { reply: string; draft: string; chances: Map<number, number> }>;
  /** The reply last read. */
  newest?: string;
  /** The scenes whose request failed, which are not asked about again. */
  failed: Set<string>;
  asking: { reply?: Asking; draft?: Asking };
}

const sceneOf = (reply: string | undefined, draft: string) =>
  JSON.stringify([reply ?? null, draft.trim()]);

export function createSpeechScenes(deps: SpeechDeps): SpeechScenes {
  const rooms = new Map<string, Room>();
  const listeners = new Set<(chatId: string) => void>();

  function room(chatId: string): Room {
    const held = rooms.get(chatId) ?? { scenes: new Map(), failed: new Set(), asking: {} };
    rooms.set(chatId, held);
    return held;
  }
  function cancel(held: Room, by: 'reply' | 'draft'): void {
    held.asking[by]?.cancel();
    held.asking[by] = undefined;
  }
  const fits = (view: RoomView) => size(view.speech.map(statement).join('\n')) <= deps.limit();
  const chanceIn = (held: Room | undefined, scene: string, entry: Entry) =>
    held?.scenes.get(scene)?.chances.get(entry.revision);

  function ask(
    chatId: string,
    held: Room,
    by: 'reply' | 'draft',
    { reply, draft }: { reply: string; draft: string },
    turns: ReadonlyArray<Pick<Turn, 'role' | 'content'>>,
    entries: ReadonlyArray<Entry>,
  ): void {
    const credential = deps.credential(chatId);
    const scene = sceneOf(reply, draft);
    const going = held.asking[by];
    if (going?.scene === scene && entries.every((entry) => going.revisions.has(entry.revision))) {
      return;
    }
    cancel(held, by);
    if (!credential || !entries.length || held.failed.has(scene)) {
      return;
    }
    const controller = new AbortController();
    const send = async (signal: AbortSignalLike) => {
      const answer = await askScene(
        deps,
        `Who is in the scene of chat ${chatId}`,
        turns,
        entries,
        question,
        { credential, timeoutMs: TIMEOUT_MS, signal },
      );
      if (signal.aborted) {
        return;
      }
      held.asking[by] = undefined;
      if (!answer.ok) {
        held.failed.add(scene);
        return deps.warn(
          `Cannot tell who is in the scene of chat ${chatId}, so how its characters speak goes as far as it fits: ${answer.error.message}`,
        );
      }
      const known = held.scenes.get(scene) ?? { reply, draft, chances: new Map<number, number>() };
      answer.chances.forEach((chance, revision) => known.chances.set(revision, chance));
      // Of drafts, only the one last answered is kept, for a reroll of the reply to it.
      for (const [each, { draft: other }] of held.scenes) {
        if (draft && other) {
          held.scenes.delete(each);
        }
      }
      held.scenes.set(scene, known);
      listeners.forEach((listener) => listener(chatId));
    };
    const stop = by === 'draft' ? deps.later(() => void send(controller.signal), REST_MS) : null;
    held.asking[by] = {
      scene,
      revisions: new Set(entries.map((entry) => entry.revision)),
      cancel() {
        stop?.();
        controller.abort();
      },
    };
    if (!stop) {
      void send(controller.signal);
    }
  }

  return {
    read(chatId, view, recent) {
      const replies = repliesOf(recent);
      if (!replies.length) {
        return;
      }
      const [reply] = replies;
      const held = room(chatId);
      held.newest = reply;
      for (const [scene, { reply: after }] of held.scenes) {
        if (!replies.includes(after)) {
          held.scenes.delete(scene);
        }
      }
      const scene = sceneOf(reply, '');
      const entries = view.speech.filter((entry) => chanceIn(held, scene, entry) === undefined);
      ask(chatId, held, 'reply', { reply, draft: '' }, recent, fits(view) ? [] : entries);
    },
    typed(chatId, view, recent, draft) {
      const reply = repliesOf(recent ?? [])[0] as string | undefined;
      const held = room(chatId);
      if (!recent || reply === undefined || !draft.trim() || fits(view)) {
        return cancel(held, 'draft');
      }
      const scene = sceneOf(reply, draft);
      const entries = view.speech.filter(
        (entry) =>
          (chanceIn(held, sceneOf(reply, ''), entry) ?? 0) < PRESENT &&
          chanceIn(held, scene, entry) === undefined,
      );
      const turns = [...recent, { role: 'user', content: draft }];
      ask(chatId, held, 'draft', { reply, draft: draft.trim() }, turns, entries);
    },
    of(chatId, view, recent, text) {
      const held = rooms.get(chatId);
      const reply = recent ? repliesOf(recent)[0] : held?.newest;
      const chance = (entry: Entry) =>
        Math.max(
          chanceIn(held, sceneOf(reply, ''), entry) ?? 0,
          chanceIn(held, sceneOf(reply, text), entry) ?? 0,
        );
      const present = view.speech
        .filter((entry) => chance(entry) >= PRESENT)
        .sort((a, b) => chance(b) - chance(a));
      return { present, others: view.speech.filter((entry) => !present.includes(entry)) };
    },
    close(chatId) {
      for (const [id, held] of rooms) {
        if (chatId === null || id === chatId) {
          cancel(held, 'reply');
          cancel(held, 'draft');
          rooms.delete(id);
        }
      }
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
