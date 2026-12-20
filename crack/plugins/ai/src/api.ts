// What the ai plugin offers the plugins that call a model. A plugin gets it with useAi() in its
// init stage, which runs the ai plugin's own init first when that has not run yet.
import type { OptionGroup } from '../../lib/kit.tsx';
import type { thinkingLevel } from './antigravity.ts';
import type { chooseCredential, Credential, credentialGroups, credentialLabel, isProvider, missingCredential, Provider } from './credentials.ts';
import type { Decide } from './decide.ts';
import type { Generate } from './generate.ts';
import type { defaultModel } from './models.ts';
import { isRecord } from '../../lib/util.ts';

/**
 * The ai plugin's helpers: its model lists (including user-defined custom models) and how it
 * chooses and describes a credential. Other plugins call these instead of importing them, so their
 * scripts do not carry their own copies of the model catalog and of Antigravity's library.
 */
export interface AiHelpers {
  providerModels: (provider: Provider, credential?: Pick<Credential, 'models'> | null) => OptionGroup[];
  providerModelIds: (provider: Provider) => string[];
  defaultModel: typeof defaultModel;
  thinkingLevel: typeof thinkingLevel;
  chooseCredential: typeof chooseCredential;
  credentialGroups: typeof credentialGroups;
  credentialLabel: typeof credentialLabel;
  missingCredential: typeof missingCredential;
  isProvider: typeof isProvider;
}

export interface Ai extends AiHelpers {
  /** Resolves once the stored credentials and custom models are loaded. Until then there are none. */
  ready: Promise<void>;
  /**
   * The credentials as they are now, for a plugin to offer the user the choice among them and to
   * say what the chosen one lacks. The user adds and edits them in this plugin's own settings.
   */
  credentials: () => readonly Credential[];
  /** Asks a model of the provider whose credential the call names. */
  generate: Generate;
  /** Asks the decision model of the provider whose credential the call names. */
  decide: Decide;
}

export const AI_PLUGIN = 'ai';

function isAi(value: unknown): value is Ai {
  return isRecord(value) && typeof value.credentials === 'function' && typeof value.generate === 'function';
}

/** The ai plugin's API. Throws when the plugin is not in the app or has stopped. */
export function useAi(): Ai {
  const ai = palace.plugins.use(AI_PLUGIN);
  if (!isAi(ai)) throw new Error(`The ${AI_PLUGIN} plugin is not running`);
  return ai;
}

let helpers: AiHelpers | undefined;

/**
 * The ai plugin's helpers, for code with no `Ai` at hand. Gets them with useAi() on the first call,
 * so call it in or after init, never when a file loads. They hold no state, so they are kept, and
 * keep working after the ai plugin stops.
 */
export function aiHelpers(): AiHelpers {
  return (helpers ??= useAi());
}
