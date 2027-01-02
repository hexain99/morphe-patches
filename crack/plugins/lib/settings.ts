// A plugin's settings, or another JSON document of its database, held in memory so that a screen or a
// hook reads them at once.
//
// Crack draws before the stored settings are read, and a read can fail. A change made before then
// applies at once and is made again on what is read, and nothing is written until a read succeeds,
// since a write replaces the whole document. After a failed read, the next change reads again.
import type { Documents } from './documents.ts';
import { errorMessage } from './util.ts';

export interface SettingsStore<T> {
  /** The settings as they are now: the same value until one changes. */
  get: () => T;
  /** Whether the stored settings were read. Until then `get` answers the defaults and the changes since. */
  isLoaded: () => boolean;
  /**
   * Changes the settings and stores them. Before they are read, `update` runs again on what is read,
   * so it must set the value the user chose, never flip or extend one it found outside its argument.
   */
  change: (update: (current: T) => T) => void;
  /** Calls back after each change, and once the stored settings are read. Returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /** Settles once the reads and writes asked for so far have ended, also when one failed. Never rejects. */
  settled: () => Promise<void>;
  /** For api.backup: the whole document, which an import replaces. Both reject when it cannot be read or stored. */
  backup: PalaceBackup;
}

/**
 * Starts reading the document `name`, "settings" unless given. `parse` makes the settings of what was
 * stored, or of null when nothing was, and must not throw: a stored text that is not JSON counts as
 * nothing. `report` gets why a read or a write failed.
 */
export function createSettingsStore<T>(options: {
  documents: Documents;
  name?: string;
  parse: (stored: unknown) => T;
  report: (message: string) => void;
}): SettingsStore<T> {
  const { documents, name = 'settings', parse, report } = options;
  const listeners = new Set<() => void>();
  let value = parse(null);
  let loaded = false;
  /** The changes made before the stored settings were read. */
  let early: Array<(current: T) => T> = [];

  function notify() {
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        report(`A listener to the ${name} failed: ${errorMessage(error)}`);
      }
    });
  }

  async function load() {
    try {
      const text = await documents.read(name);
      loaded = true;
      if (text != null) {
        value = early.reduce((current, update) => update(current), parse(JSON.parse(text)));
      }
    } catch (error) {
      report(`Cannot read the ${name}: ${errorMessage(error)}`);
    }
    if (loaded) {
      early = [];
      notify();
    }
  }

  async function save() {
    if (!loaded) {
      await load();
    }
    if (loaded) {
      await documents.write(name, JSON.stringify(value));
    }
  }

  let work = load();

  /** Changes the settings at once. Resolves once they are stored, or the read before that failed, and rejects when they cannot be. */
  function change(update: (current: T) => T): Promise<void> {
    value = update(value);
    if (!loaded) {
      early.push(update);
    }
    const saved = work.then(save);
    work = saved.catch((error: unknown) =>
      report(`Cannot save the ${name}: ${errorMessage(error)}`),
    );
    notify();
    return saved;
  }

  function requireLoaded() {
    if (!loaded) {
      throw new Error('저장된 설정을 읽지 못함');
    }
  }

  return {
    get: () => value,
    isLoaded: () => loaded,
    change(update) {
      change(update).catch(() => {});
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    settled: () => work,
    backup: {
      version: 1,
      async export() {
        await work;
        if (!loaded) {
          await change((current) => current);
        }
        requireLoaded();
        return value;
      },
      async import(data) {
        const imported = parse(data);
        await change(() => imported);
        requireLoaded();
      },
    },
  };
}
