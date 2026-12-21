// A room's change history, read from its chain (graph.ts) and nothing else: each checkpoint is one
// item, and what it changed is the difference between the room's view before it and after it, so
// the history shows the same entries the memory page does and nothing the view filters out. A
// rewind's "before" is the head the room left, so it lists what the rewind took back.
import type { CheckpointCause } from '../schema.ts';
import type { Attached } from './facts.ts';
import type { Graph, Step } from './graph.ts';
import { type Entry, prepareView } from './view.ts';

/** What wrote a step: a stored cause, or for a batch learned before causes were kept, 'learned'. */
export type ChangeCause = CheckpointCause | 'learned';

export interface EntryChange {
  change: 'added' | 'changed' | 'removed';
  /** The entry as the step left it, or for a removal as it was before. */
  entry: Entry;
  /** What a changed entry said before the step. */
  before?: Entry;
}

export interface LogItem {
  checkpoint: number;
  /** When it happened, or null for a step from before that was kept. */
  at: number | null;
  cause: ChangeCause;
  /** For a learned batch, the messages it read. */
  messages?: { from: number; through: number };
  /** For a learned batch, the model's summary of what it learned, or ''. */
  summary?: string;
  /** For a rewind, the first message learned again, and how many learned batches and player edits it took back. */
  rewound?: { from: number; learned: number; edits: number };
  /** For a change of collections, which ones, from what release to what, null for off. */
  collections?: { title: string; was: number | null; release: number | null }[];
  changes: EntryChange[];
}

export interface Changelog {
  /** Newest first. */
  items: LogItem[];
  /** Whether older items are left out. */
  more: boolean;
  /** The nodes the room shows now, whose entries the memory page can open. */
  present: ReadonlySet<string>;
}

export interface ChangelogDeps {
  graph: Pick<Graph, 'room' | 'chain' | 'candidatesAt' | 'collections'>;
  attached(revisions: readonly number[]): Promise<Attached>;
}

const PLAYER: readonly (ChangeCause | null)[] = ['edit', 'delete', 'restore'];

/** What wrote the step, or null for one that changes nothing the player made, such as the empty root of a room's first pin. */
function causeOf(step: Step): ChangeCause | null {
  if (step.cause) return step.cause;
  if (step.learned) return 'learned';
  if (step.pins.length) return 'pin';
  if (step.revisions) return step.removals === step.revisions ? 'delete' : 'edit';
  return null;
}

/**
 * The newest `limit` steps of the room's change history. A player's step that changed only what the
 * room hides is left out, so the history does not show that something was made secret.
 */
export async function readChangelog(
  deps: ChangelogDeps,
  chatId: string,
  limit: number,
): Promise<Changelog> {
  const { graph } = deps;
  const head = await graph.room(chatId);
  if (!head) return { items: [], more: false, present: new Set() };
  const steps = await graph.chain(head.head);
  const views = new Map<
    number,
    Promise<{ entries: Map<string, Entry>; visible: Set<string>; all: Set<string> }>
  >();
  const viewAt = (checkpoint: number | null) => {
    if (checkpoint === null)
      return Promise.resolve({
        entries: new Map<string, Entry>(),
        visible: new Set<string>(),
        all: new Set<string>(),
      });
    let view = views.get(checkpoint);
    if (!view) {
      view = graph.candidatesAt(checkpoint).then(async (candidates) => {
        const prepared = prepareView(
          chatId,
          candidates,
          await deps.attached(candidates.map((candidate) => candidate.revision)),
        );
        const visible = new Set(
          [...prepared.entries, ...prepared.known].map((each) => each.nodeId),
        );
        return {
          entries: new Map(prepared.entries.map((entry) => [entry.nodeId, entry])),
          visible,
          all: new Set(candidates.map((candidate) => candidate.nodeId)),
        };
      });
      views.set(checkpoint, view);
    }
    return view;
  };
  const now = await viewAt(head.head);
  // What the room hides now stays out of every step, also from before it was hidden.
  const hidden = new Set([...now.all].filter((nodeId) => !now.visible.has(nodeId)));
  const titles = new Map(
    (await graph.collections()).map((collection) => [collection.id, collection.title]),
  );

  // Message ranges and collection changes depend on what came before, so walk from the oldest.
  const learnedThrough = new Map<number, number>();
  const pinsBefore = new Map<number, Map<string, number | null>>();
  let through = 0;
  let pins = new Map<string, number | null>();
  for (const step of [...steps].reverse()) {
    learnedThrough.set(step.id, through);
    pinsBefore.set(step.id, pins);
    if (step.learned) through = step.throughPos;
    if (step.pins.length)
      pins = new Map([
        ...pins,
        ...step.pins.map(({ collectionId, release }): [string, number | null] => [
          collectionId,
          release,
        ]),
      ]);
  }

  const listed = steps.filter((step) => causeOf(step) !== null);
  const items: LogItem[] = [];
  let read = 0;
  for (const step of listed) {
    if (items.length === limit) break;
    read++;
    const cause = causeOf(step)!;
    const before = await viewAt(cause === 'rewind' ? step.rewoundFrom : step.parentId);
    const after = await viewAt(step.id);
    const changes: EntryChange[] = [];
    for (const [nodeId, entry] of after.entries) {
      if (hidden.has(nodeId)) continue;
      const was = before.entries.get(nodeId);
      if (!was) changes.push({ change: 'added', entry });
      else if (was.revision !== entry.revision)
        changes.push({ change: 'changed', entry, before: was });
    }
    for (const [nodeId, entry] of before.entries)
      if (!hidden.has(nodeId) && !after.entries.has(nodeId))
        changes.push({ change: 'removed', entry });
    if (!changes.length && (PLAYER.includes(cause) || cause === 'forget')) continue;
    const item: LogItem = { checkpoint: step.id, at: step.at, cause, changes };
    if (step.learned && cause !== 'forget' && cause !== 'reset')
      item.messages = { from: (learnedThrough.get(step.id) || 0) + 1, through: step.throughPos };
    if (step.summary) item.summary = step.summary;
    if (cause === 'rewind') {
      const onto = steps.find((each) => each.id === step.parentId);
      const left = step.rewoundFrom === null ? [] : await graph.chain(step.rewoundFrom);
      const end = left.findIndex((each) => each.id === step.parentId);
      const taken = end < 0 ? left : left.slice(0, end);
      item.rewound = {
        from: (onto?.throughPos || 0) + 1,
        learned: taken.filter((each) => each.learned).length,
        edits: taken.filter((each) => PLAYER.includes(causeOf(each))).length,
      };
    } else if (step.pins.length && cause !== 'reset') {
      const had = pinsBefore.get(step.id);
      item.collections = step.pins
        .filter(({ collectionId, release }) => had?.get(collectionId) !== release)
        .map(({ collectionId, release }) => ({
          title: titles.get(collectionId) || '',
          was: had?.get(collectionId) ?? null,
          release,
        }));
    }
    items.push(item);
  }
  return { items, more: read < listed.length, present: new Set(now.entries.keys()) };
}
