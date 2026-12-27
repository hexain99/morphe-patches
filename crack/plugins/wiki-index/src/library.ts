// The stories' wikis on the device. A stored wiki is used only once Crack has said, since the player
// last entered a chat of the story, that they may still read it and that the story has not changed;
// one of an earlier version is kept but not used until the player reads the wiki again.
import type { CrackRequest } from '../../lib/crack-chat.ts';
import { errorMessage } from '../../lib/util.ts';
import { readEdition, readWork, sameEdition } from './wiki.ts';
import type { Work } from './wiki.ts';

export interface WorkStore {
  read(story: string): Promise<Work | null>;
  write(work: Work): Promise<void>;
  remove(story: string): Promise<void>;
}

/** What a screen shows of a story's wiki. */
export interface Shelf {
  /** The wiki in use, which may lack pages. */
  work: Work | null;
  /** Whether a whole one is stored. */
  stored: boolean;
  /** The pages read so far, while the wiki is being read. */
  reading: { done: number; total: number } | null;
  /** What came of the last read or check. */
  note: string;
  bad: boolean;
}

export interface Library {
  shelf(story: string): Shelf;
  /** The story's wiki to use now, or null. Never rejects: the shelf says why there is none. */
  open(story: string): Promise<Work | null>;
  /** Has the next `open` ask Crack again whether the stored wiki still holds. */
  recheck(story: string): void;
  /** Reads the wiki from Crack and stores it, or, with `missing`, only the pages that could not be read. Never rejects. */
  load(story: string, missing?: boolean): Promise<void>;
  cancel(story: string): void;
  /** Takes the wiki off the device. Rejects when it could not be. */
  remove(story: string): Promise<void>;
  onChange(listener: () => void): () => void;
  stop: () => void;
}

const EMPTY: Shelf = { work: null, stored: false, reading: null, note: '', bad: false };

export function createLibrary(deps: { request: CrackRequest; store: WorkStore }): Library {
  const { request, store } = deps;
  const shelves = new Map<string, Shelf>();
  /** What `open` found for each story, until the next `recheck`. */
  const opened = new Map<string, Promise<Work | null>>();
  const readers = new Map<string, InstanceType<typeof AbortController>>();
  /** The stories whose wiki in use is not the stored one, so opening the stored one would lose it. */
  const unstored = new Set<string>();
  const listeners = new Set<() => void>();
  const shelf = (story: string) => shelves.get(story) ?? EMPTY;
  function change(story: string, next: Partial<Shelf>): void {
    shelves.set(story, { ...shelf(story), ...next });
    listeners.forEach((listener) => listener());
  }

  async function check(story: string): Promise<Work | null> {
    const stored = await store.read(story);
    if (!stored) {
      return null;
    }
    change(story, { stored: true });
    if (!sameEdition(stored, await readEdition(request, story))) {
      throw new Error('저장한 뒤 작품이 바뀌었습니다. 위키를 다시 불러와 주세요.');
    }
    return stored;
  }

  function open(story: string): Promise<Work | null> {
    const known = opened.get(story);
    if (known) {
      return known;
    }
    const opening: Promise<Work | null> = check(story).then(
      (work) => {
        if (opened.get(story) === opening) {
          change(story, { work, note: work ? '저장본 열림' : '', bad: false });
        }
        return work;
      },
      (error: unknown) => {
        if (opened.get(story) === opening) {
          opened.delete(story);
          change(story, { work: null, note: errorMessage(error), bad: true });
        }
        return null;
      },
    );
    opened.set(story, opening);
    return opening;
  }

  function cancel(story: string): void {
    readers.get(story)?.abort();
    if (readers.delete(story)) {
      change(story, { reading: null, note: '중단했습니다. 저장본은 그대로입니다.', bad: false });
    }
  }

  return {
    shelf,
    open,
    cancel,
    recheck(story) {
      if (!readers.has(story) && !unstored.has(story)) {
        opened.delete(story);
      }
    },
    async load(story, missing = false) {
      if (readers.has(story)) {
        return;
      }
      const reader = new AbortController();
      const current = () => readers.get(story) === reader;
      readers.set(story, reader);
      change(story, { reading: { done: 0, total: 1 }, note: '', bad: false });
      try {
        const work = await readWork(request, story, {
          before: missing ? shelf(story).work : null,
          signal: reader.signal,
          progress: (done, total) => {
            if (current()) {
              change(story, { reading: { done, total } });
            }
          },
        });
        if (!current()) {
          return;
        }
        let note = '이 기기에 저장했습니다.';
        let { stored } = shelf(story);
        let bad = false;
        if (work.errors.length) {
          note = `문서 ${work.errors.length}개를 읽지 못해 저장하지 않았습니다. 앱을 닫을 때까지는 읽은 문서만 사용합니다.`;
          bad = true;
        } else {
          try {
            await store.write(work);
            stored = true;
          } catch {
            note = '저장하지 못했습니다. 앱을 닫을 때까지만 사용합니다.';
            bad = true;
          }
        }
        if (current()) {
          opened.set(story, Promise.resolve(work));
          if (bad) {
            unstored.add(story);
          } else {
            unstored.delete(story);
          }
          change(story, { work, stored, note, bad });
        }
      } catch (error) {
        if (current()) {
          change(story, { note: errorMessage(error), bad: true });
        }
      } finally {
        if (current()) {
          readers.delete(story);
          change(story, { reading: null });
        }
      }
    },
    async remove(story) {
      cancel(story);
      await store.remove(story);
      opened.delete(story);
      unstored.delete(story);
      change(story, { ...EMPTY, note: '저장본을 지웠습니다.' });
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop: () => readers.forEach((reader) => reader.abort()),
  };
}
