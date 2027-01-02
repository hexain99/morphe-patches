// One file with the data of every plugin that registered api.backup, and taking such a file back. Each
// plugin's part is its own: one that fails, on either way, leaves the others alone and is reported.
import * as v from 'valibot';
import { packFile, unpackFile } from '../../lib/packed-file.ts';
import type { FileBinary } from '../../lib/packed-file.ts';
import { errorMessage } from '../../lib/util.ts';

export const FORMAT = 'palace-backup';
const VERSION = 1;
const NOT_A_BACKUP = '플러그인 데이터 파일이 아님';

const partSchema = v.object({
  /** The plugin's name, for an app that lacks it. */
  name: v.string(),
  /** The version of the plugin's data (PalaceBackup). */
  version: v.number(),
  data: v.unknown(),
});
const fileSchema = v.object({
  format: v.literal(FORMAT),
  version: v.number(),
  exportedAt: v.number(),
  /** By plugin ID. */
  plugins: v.record(v.string(), partSchema),
});
export type BackupFile = v.InferOutput<typeof fileSchema>;

export interface Failure {
  name: string;
  reason: string;
}

type Registered = ReturnType<Palace['plugins']['backups']>;

/** What an error says. The bridge's is a Java stack trace, whose first line says what failed. */
const reasonOf = (error: unknown) => errorMessage(error).split('\n')[0];

/** The data of every plugin, with its secrets when the file is to be encrypted. */
export async function collect(
  registered: Registered,
  secrets: boolean,
): Promise<{ file: BackupFile; failed: Array<Failure> }> {
  const plugins: BackupFile['plugins'] = {};
  const failed: Array<Failure> = [];
  for (const { id, name, backup } of registered) {
    try {
      const data = await backup.export({ secrets });
      if (data !== undefined) {
        plugins[id] = { name, version: backup.version, data };
      }
    } catch (error) {
      failed.push({ name, reason: reasonOf(error) });
    }
  }
  return {
    file: { format: FORMAT, version: VERSION, exportedAt: Date.now(), plugins },
    failed,
  };
}

/** The file's text, encrypted to the password unless it is ''. */
export const writeFile = (binary: FileBinary, file: BackupFile, password: string) =>
  packFile(binary, FORMAT, file, password);

/** The backup in a file's text. Throws, with why for the player, for anything else. */
export async function readFile(
  binary: FileBinary,
  text: string,
  password: string,
): Promise<BackupFile> {
  const raw = await unpackFile(binary, FORMAT, text, password, {
    foreign: NOT_A_BACKUP,
    damaged: '파일이 손상됨',
  });
  const result = v.safeParse(fileSchema, raw);
  if (!result.success) {
    throw new Error(NOT_A_BACKUP);
  }
  if (result.output.version !== VERSION) {
    throw new Error(`이 버전에서 읽을 수 없는 파일 (버전 ${result.output.version})`);
  }
  return result.output;
}

export interface Restored {
  /** The plugins that took their data. */
  names: Array<string>;
  failed: Array<Failure>;
  /** The plugins this app lacks, or that are off. */
  missing: Array<string>;
  /** Whether some of it is in force only after the app starts again. */
  restart: boolean;
}

/** Gives each plugin its part of the file. */
export async function restore(registered: Registered, file: BackupFile): Promise<Restored> {
  const restored: Restored = { names: [], failed: [], missing: [], restart: false };
  for (const [id, { name, version, data }] of Object.entries(file.plugins)) {
    const plugin = registered.find((each) => each.id === id);
    if (!plugin) {
      restored.missing.push(name);
      continue;
    }
    try {
      if (version > plugin.backup.version) {
        throw new Error('더 새로운 버전의 앱에서 내보낸 데이터임');
      }
      if ((await plugin.backup.import(data, { version })) === 'restart') {
        restored.restart = true;
      }
      restored.names.push(name);
    } catch (error) {
      restored.failed.push({ name, reason: reasonOf(error) });
    }
  }
  return restored;
}
