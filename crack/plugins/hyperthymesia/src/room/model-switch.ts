// The switches of features that ask a text model, each with the AI connection and model it asks when
// the player chose ones apart from those rooms learn with: turning drafts into search queries, and
// checking replies, whose corrections that model writes. They are stored settings every room shares,
// kept in memory. A switch loads together with its model, so nothing goes to the learning model before
// the choice is known.
import { readSettings, storeSettings } from './consent.ts';
import type { Switch } from './consent.ts';
import type { LearnModel } from './learning.ts';
import type { Orm } from '../../../lib/database.ts';
import { errorMessage } from '../../../lib/util.ts';

export interface ModelSwitch extends Switch {
  /** Who writes for the feature, or undefined for the model rooms learn with, also while the choice still loads. */
  model(): LearnModel | undefined;
  /** Stores who writes, undefined for the model rooms learn with, then puts it in force. Rejects, with it as it was, when it cannot be stored. */
  setModel(model: LearnModel | undefined): Promise<void>;
}

/** The switch stored as `name`, off at first, with its model stored under `prefix`. `ready` resolves once the database can be read. */
export function createModelSwitch(
  orm: Orm,
  ready: Promise<void>,
  warn: (message: string) => void,
  name: string,
  prefix: string,
): ModelSwitch {
  const CREDENTIAL = `${prefix}.credential`;
  const MODEL = `${prefix}.model`;
  const REASONING = `${prefix}.reasoning`;
  const REASONING_BUDGET = `${prefix}.reasoning_budget`;
  let on = false;
  let chosen: LearnModel | undefined;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  const loaded = ready
    .then(() => readSettings(orm, [name, CREDENTIAL, MODEL, REASONING, REASONING_BUDGET]))
    .then(
      (named) => {
        on = named.get(name) === '1';
        const credential = named.get(CREDENTIAL);
        chosen = credential
          ? {
              credential,
              model: named.get(MODEL) || '',
              reasoning: named.get(REASONING) || 'default',
              reasoningBudget: Number(named.get(REASONING_BUDGET)),
            }
          : undefined;
      },
      (error: unknown) =>
        warn(`Cannot read the switch ${name} and its model, so it is off: ${errorMessage(error)}`),
    )
    .then(notify);

  return {
    loaded,
    on: () => on,
    model: () => chosen,
    async set(next) {
      await loaded;
      await storeSettings(orm, { [name]: next ? '1' : '0' });
      on = next;
      notify();
    },
    async setModel(model) {
      await loaded;
      await storeSettings(orm, {
        [CREDENTIAL]: model?.credential ?? '',
        [MODEL]: model?.model ?? '',
        [REASONING]: model?.reasoning ?? '',
        [REASONING_BUDGET]: String(model?.reasoningBudget ?? ''),
      });
      chosen = model;
      notify();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
