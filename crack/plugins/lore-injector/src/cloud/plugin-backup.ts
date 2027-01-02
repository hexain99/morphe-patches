// The injector's part of a backup of every plugin (api.backup): what a cloud save holds, which leaves
// out API keys, vectors, history, and logs. Importing one puts the file's packs, settings, and chats in
// place of those of the same name, and keeps the rest.
import type { App } from '../app.ts';
import {
  analyzeBackupConflicts,
  exportFullBackup,
  importFullBackup,
  readBackup,
} from '../store/backup.ts';
import type { Backup, ImportReport } from '../store/backup.ts';
import type { Store } from '../store/store.ts';
import { isRecord } from '../../../lib/util.ts';
import { embedTouchedPacks } from './restore.ts';

type ChatState = Record<string, unknown>;

/**
 * Puts what the backup holds of each chat in place of that chat's own. A merge gives the entries new
 * IDs, and a chat names those it switched off, those that cool down, and those mentioned last by ID.
 */
function takeChats(store: Store, backup: Backup, entryIds: ImportReport['entryIds']): void {
  const idOf = (id: unknown) => entryIds.get(Number(id)) ?? undefined;
  const asIs = (state: unknown) => state;
  const listed = (state: unknown) =>
    Array.isArray(state) ? state.map(idOf).filter((id) => id !== undefined) : [];
  const keyed = (state: unknown) =>
    Object.fromEntries(
      Object.entries(isRecord(state) ? state : {}).flatMap(([key, value]) => {
        const id = idOf(key);
        return id === undefined ? [] : [[String(id), value]];
      }),
    );
  const merged = (current: unknown, imported: unknown, read: (state: unknown) => unknown) => ({
    ...(isRecord(current) ? current : null),
    ...Object.fromEntries(
      Object.entries(isRecord(imported) ? imported : {}).map(([chat, state]) => [
        chat,
        read(state),
      ]),
    ),
  });

  const { config } = store.settings;
  const { settings } = backup;
  store.settings.replace({
    ...config,
    urlPacks: merged(config.urlPacks, settings.urlPacks, asIs),
    urlAutoExtPacks: merged(config.urlAutoExtPacks, settings.urlAutoExtPacks, asIs),
    urlDisabledEntries: merged(config.urlDisabledEntries, settings.urlDisabledEntries, listed),
    urlCooldownMaps: merged(config.urlCooldownMaps, settings.urlCooldownMaps, keyed),
  });
  for (const [key, read] of [
    ['lore-active-packs-v1', asIs],
    ['lore-turn-counters', asIs],
    ['lore-last-mention', keyed],
  ] as const) {
    if (key in backup.localStorage) {
      const imported: unknown = JSON.parse(backup.localStorage[key]);
      store.values.set(key, merged(store.values.get<ChatState>(key, {}), imported, read));
    }
  }
}

/** Stores a backup in place of the packs, settings, and chats it names. */
export function takeBackup(store: Store, backup: Backup): ImportReport {
  const { packPlan } = analyzeBackupConflicts(store, backup).defaultPlan;
  const report = importFullBackup(store, backup, 'merge', {
    packPlan: Object.fromEntries(
      Object.keys(packPlan).map((name) => [name, { action: 'replace', targetName: name }]),
    ),
    // For entries of no pack, which all go in one that is not replaced.
    entryConflictMode: 'update',
    settingsMode: 'backup',
    pageMode: 'keep',
  });
  takeChats(store, backup, report.entryIds);
  return report;
}

export function pluginBackup(app: App): PalaceBackup {
  return {
    version: 1,
    async export() {
      await app.ready;
      return exportFullBackup(app.store);
    },
    async import(data) {
      const backup = readBackup(data);
      await app.ready;
      const { touchedPacks } = takeBackup(app.store, backup);
      await app.store.flush();
      // The vectors are made again through the AI connection, which can take minutes, and the lore works without them.
      void embedTouchedPacks(app, touchedPacks, () => {});
    },
  };
}
