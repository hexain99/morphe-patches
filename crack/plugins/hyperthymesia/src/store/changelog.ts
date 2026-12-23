// A room's change history, read from its chain (graph.ts) and nothing else: each checkpoint is one
// item, and what it changed is the difference between the room's view before it and after it, so
// the history shows the same entries the memory page does and nothing the view filters out. A
// rewind's "before" is the head the room left, so it lists what the rewind took back.
import type { CheckpointCause } from '../schema.ts';
import { pairKey } from './facts.ts';
import type { Graph, HistoricalEntry } from './graph.ts';
import { visibleRows } from './view.ts';

type Entry = Pick<HistoricalEntry, 'revision' | 'nodeId' | 'title' | 'body'>;

export interface EntryChange {
  change: 'added' | 'changed' | 'removed';
  /** The entry as the step left it, or for a removal as it was before. */
  entry: Entry;
  /** What a changed entry said before the step. */
  before?: Entry;
}

export interface LogItem {
  checkpoint: number;
  /** When it happened. */
  at: number;
  cause: CheckpointCause;
  /** For a learned batch, the messages it read. */
  messages?: { from: number; through: number };
  /** For a learned batch, the model's summary of what it learned, or ''. */
  summary?: string;
  /** For a rewind, the first message learned again, and how many learned batches and player edits it took back. */
  rewound?: { from: number; learned: number; edits: number };
  /** For a change of collections, which ones, from what release to what, null for off. */
  collections?: Array<{ title: string; was: number | null; release: number | null }>;
  changes: Array<EntryChange>;
}

export interface Changelog {
  /** Newest first. */
  items: Array<LogItem>;
  /** Whether older items are left out. */
  more: boolean;
  /** The nodes the room shows now, whose entries the memory page can open. */
  present: ReadonlySet<string>;
}

export interface ChangelogDeps {
  graph: Pick<Graph, 'room' | 'chain' | 'historyEntries' | 'collections'>;
  same(pairs: ReadonlyArray<readonly [number, number]>): Promise<Set<string>>;
}

const PLAYER: ReadonlySet<CheckpointCause | null> = new Set(['edit', 'delete', 'restore']);

function entriesAt(rows: Array<HistoricalEntry>, checkpoint: number) {
  const current = rows.filter(
    (row) => row.from <= checkpoint && (row.until === null || checkpoint < row.until),
  );
  const { entries } = visibleRows(current, (row) => row.roles);
  return new Map<string, Entry>(entries.map((entry) => [entry.nodeId, entry]));
}

/**
 * The newest `limit` steps of the room's change history. A player's step that changed no entry is
 * left out, and so is one that only turned on or off a collection deleted since.
 */
export async function readChangelog(
  deps: ChangelogDeps,
  chatId: string,
  limit: number,
): Promise<Changelog> {
  const { graph } = deps;
  const head = await graph.room(chatId);
  if (!head) {
    return { items: [], more: false, present: new Set() };
  }
  const steps = await graph.chain(head.head);
  let rows: Array<HistoricalEntry> = [];
  let oldest = -1;
  const viewAt = async (index: number) => {
    if (index >= steps.length) {
      return new Map<string, Entry>();
    }
    if (index > oldest) {
      oldest = index;
      while (oldest < steps.length - 1 && oldest - index < limit && !steps[oldest].pins.length) {
        oldest++;
      }
      rows = await graph.historyEntries(steps[index].id, steps[oldest].id);
    }
    return entriesAt(rows, steps[index].id);
  };
  let cursor = await viewAt(0);
  const present = new Set(cursor.keys());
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
    if (step.learned) {
      through = step.throughPos;
    }
    if (step.pins.length) {
      pins = new Map([
        ...pins,
        ...step.pins.map(({ collectionId, release }): [string, number | null] => [
          collectionId,
          release,
        ]),
      ]);
    }
  }

  const items: Array<LogItem> = [];
  let read = 0;
  for (const step of steps) {
    if (items.length === limit) {
      break;
    }
    read++;
    const current = cursor;
    cursor = await viewAt(read);
    const cause = step.cause;
    if (cause === null) {
      continue;
    }
    let before = cursor;
    if (cause === 'rewind') {
      const left = step.rewoundFrom;
      before =
        left === null
          ? new Map<string, Entry>()
          : entriesAt(await graph.historyEntries(left, left), left);
    }
    const changes: Array<EntryChange> = [];
    for (const [nodeId, entry] of current) {
      const was = before.get(nodeId);
      if (!was) {
        changes.push({ change: 'added', entry });
      } else if (was.revision !== entry.revision) {
        changes.push({ change: 'changed', entry, before: was });
      }
    }
    for (const [nodeId, entry] of before) {
      if (!current.has(nodeId)) {
        changes.push({ change: 'removed', entry });
      }
    }
    // Taking out deleted messages leaves an entry that others still support saying what it said.
    if (cause === 'forget') {
      const unchanged = await deps.same(
        changes.flatMap((each) =>
          each.before ? [[each.before.revision, each.entry.revision]] : [],
        ),
      );
      for (let index = changes.length - 1; index >= 0; index--) {
        const before = changes[index].before;
        if (before && unchanged.has(pairKey(before.revision, changes[index].entry.revision))) {
          changes.splice(index, 1);
        }
      }
    }
    const unpinned = cause === 'pin' && !step.pins.length;
    if (!changes.length && (PLAYER.has(cause) || cause === 'forget' || unpinned)) {
      continue;
    }
    const item: LogItem = { checkpoint: step.id, at: step.at, cause, changes };
    if (step.learned && cause !== 'forget' && cause !== 'reset') {
      item.messages = { from: (learnedThrough.get(step.id) || 0) + 1, through: step.throughPos };
    }
    if (step.summary) {
      item.summary = step.summary;
    }
    if (cause === 'rewind') {
      const onto = steps.find((each) => each.id === step.parentId);
      const left = step.rewoundFrom === null ? [] : await graph.chain(step.rewoundFrom);
      const end = left.findIndex((each) => each.id === step.parentId);
      const taken = end < 0 ? left : left.slice(0, end);
      item.rewound = {
        from: (onto?.throughPos || 0) + 1,
        learned: taken.filter((each) => each.learned).length,
        edits: taken.filter((each) => PLAYER.has(each.cause)).length,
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
  return { items, more: steps.slice(read).some((step) => step.cause !== null), present };
}
