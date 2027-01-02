// What the search screen shows of the sync, which starts when the screen opens and goes on after it
// closes. The first one reads the account's whole history, which takes minutes, so a long sync keeps
// the app running.
import { keepRunning } from '../../lib/background.ts';
import type { BackgroundHold } from '../../lib/background.ts';
import type { Orm } from '../../lib/database.ts';
import { errorMessage } from '../../lib/util.ts';
import type { SearchApi } from './api.ts';
import { syncChats } from './sync.ts';

/** From how many chats to read on a sync is long: it keeps the app running, and shows its progress. */
export const LONG_SYNC = 20;

export interface Snapshot {
  /** Undefined until Crack says who is signed in. */
  account: string | undefined;
  /** 'checking' until the chats to read are known. */
  state: 'idle' | 'checking' | 'reading' | 'failed';
  /** How many chats this sync has read, of how many. */
  read: number;
  of: number;
}

const IDLE: Snapshot = { account: undefined, state: 'idle', read: 0, of: 0 };

export type SearchStore = ReturnType<typeof searchStore>;

export function searchStore(
  api: SearchApi,
  orm: Orm,
  ready: Promise<void>,
  onError: (message: string) => void,
) {
  const listeners = new Set<() => void>();
  let snapshot = IDLE;
  let running: object | undefined;

  function update(fields: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...fields };
    listeners.forEach((listener) => listener());
  }

  async function run(isCurrent: () => boolean) {
    let hold: BackgroundHold | undefined;
    try {
      const [account] = await Promise.all([api.account(), ready]);
      if (!isCurrent()) {
        return;
      }
      update({ account });
      await syncChats(api, orm, account, isCurrent, (read, of) => {
        if (!isCurrent()) {
          return;
        }
        if (of >= LONG_SYNC) {
          hold ??= keepRunning('채팅 검색 준비 중');
          hold.progress(`채팅방 ${read}/${of} 읽는 중`, read, of);
        }
        update({ state: 'reading', read, of });
      });
      if (isCurrent()) {
        update({ state: 'idle' });
      }
    } catch (error) {
      if (isCurrent()) {
        onError(`Cannot read the chats: ${errorMessage(error)}`);
        update({ state: 'failed' });
      }
    } finally {
      hold?.release();
      if (isCurrent()) {
        running = undefined;
      }
    }
  }

  function start() {
    const own = {};
    running = own;
    update({ state: 'checking', read: 0, of: 0 });
    void run(() => running === own);
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    /** Starts a sync, in place of one that runs: another account may have signed in since. */
    open() {
      update({ account: undefined });
      start();
    },
    /** Starts a sync for what changed since the last one, unless one runs. */
    sync() {
      if (!running) {
        start();
      }
    },
    stop() {
      running = undefined;
    },
  };
}
