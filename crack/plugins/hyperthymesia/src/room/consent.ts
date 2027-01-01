// The switches every room shares, stored by name in `setting` and kept in memory so a reply that
// finishes reads them without waiting.
import { inArray } from 'drizzle-orm/sql';
import { setting } from '../schema.ts';
import type { Orm } from '../../../lib/database.ts';

export interface Switch {
  /** Resolves once the stored value is in memory. It never rejects: what cannot load counts as off. */
  loaded: Promise<void>;
  /** Whether the switch is on. False while the value still loads. */
  on(): boolean;
  /** Stores the value, then puts it in force. Rejects, with it as it was, when it cannot be stored. */
  set(on: boolean): Promise<void>;
  /** Calls back when the value changed or loaded. Returns the undo. */
  onChange(listener: () => void): () => void;
}

/** Stores settings by name, replacing what they held. */
export async function storeSettings(orm: Orm, values: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(values)) {
    await orm
      .insert(setting)
      .values({ name, value })
      .onConflictDoUpdate({ target: setting.name, set: { value } });
  }
}

/** Reads settings by name. */
export async function readSettings(
  orm: Orm,
  names: ReadonlyArray<string>,
): Promise<Map<string, string>> {
  const rows = await orm
    .select()
    .from(setting)
    .where(inArray(setting.name, [...names]));
  return new Map(rows.map((row) => [row.name, row.value]));
}
