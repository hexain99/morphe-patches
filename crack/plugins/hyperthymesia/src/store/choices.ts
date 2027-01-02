// What the player chose, as a backup of every plugin carries it next to the memories (backup.ts): the
// settings every room shares and which rooms use the plugin. They are the stored rows, so a setting
// added later is in it without a change here. What holds them in memory reads them when the app starts.
import * as v from 'valibot';
import type { Orm } from '../../../lib/database.ts';
import { chatOverride, optIn, setting } from '../schema.ts';
import { chunks } from './graph.ts';

const choicesSchema = v.object({
  settings: v.array(v.object({ name: v.string(), value: v.string() })),
  rooms: v.array(v.object({ chatId: v.string(), on: v.boolean() })),
  overrides: v.array(v.object({ chatId: v.string(), name: v.string(), on: v.boolean() })),
});
export type Choices = v.InferOutput<typeof choicesSchema>;

export const readChoices = (stored: unknown): Choices => v.parse(choicesSchema, stored);

export const exportChoices = (orm: Orm): Promise<Choices> =>
  orm.transaction(async (tx) => ({
    settings: await tx.select().from(setting),
    rooms: await tx.select().from(optIn),
    overrides: await tx.select().from(chatOverride),
  }));

/** Stores the choices in place of all there are. They are in force from the next start of the app. */
export const importChoices = (orm: Orm, { settings, rooms, overrides }: Choices): Promise<void> =>
  orm.transaction(async (tx) => {
    await tx.delete(setting);
    await tx.delete(optIn);
    await tx.delete(chatOverride);
    for (const rows of chunks(settings, 2)) {
      await tx.insert(setting).values(rows);
    }
    for (const rows of chunks(rooms, 2)) {
      await tx.insert(optIn).values(rows);
    }
    for (const rows of chunks(overrides, 3)) {
      await tx.insert(chatOverride).values(rows);
    }
  });
