// The models each provider offers, for the plugins that let the user choose one, and the model a
// call without one asks. Antigravity offers each account its own, so a list is for a credential.
// Users can also define custom models in AI settings, which are appended under "사용자 정의" for
// every plugin's picker.
import * as v from 'valibot';
import type { Option, OptionGroup } from '../../lib/kit.tsx';
import { ANTIGRAVITY_DEFAULT_MODEL, antigravityModels } from './antigravity.ts';
import { CODEX_DEFAULT_MODEL, CODEX_MODELS } from './codex.ts';
import { type Credential, type Provider, providerSchema } from './credentials.ts';
import { lineField, listById, record, textField } from './util.ts';

/** A model the user added in AI settings, shown in every plugin's model picker for its provider. */
const customModelSchema = v.object({
  /** Never changes, so edits keep their identity. */
  id: v.string(),
  provider: providerSchema,
  /** The model ID sent to the provider, trimmed. */
  model: lineField,
  /** What pickers show for the model, as typed. Falls back to `model` when empty. */
  label: textField,
});
export type CustomModel = v.InferOutput<typeof customModelSchema>;

/** A stored document of custom models. One without an ID or a known provider is left out. */
const customModelsFileSchema = v.pipe(
  record,
  v.object({
    models: listById(customModelSchema),
  }),
);

/** The document of the plugin's database that holds the custom models. */
export const CUSTOM_MODELS_DOCUMENT = 'custom-models';

/** A custom model with the fields given. What is missing or of another type gets its default. */
export function customModelOf(id: string, provider: Provider, fields: Record<string, unknown>): CustomModel {
  // Every other field falls back to its default, so only an ID or provider the types rule out fails.
  return v.safeParse(customModelSchema, { ...fields, id, provider }).output as CustomModel;
}

/** The custom models in a stored document. One without an ID or a known provider is left out. */
export function readCustomModels(stored: unknown): CustomModel[] {
  const result = v.safeParse(customModelsFileSchema, stored);
  return result.success ? result.output.models : [];
}

/** What a custom model shows as in a picker: its label, or its model ID while it has none. */
export function customModelLabel(entry: Pick<CustomModel, 'label' | 'model'>): string {
  return entry.label.trim() || entry.model;
}

/** Gemini's, with an API key or through Firebase AI Logic. */
const GEMINI: OptionGroup[] = [
  ['Gemini', [['Helium', 'gemini-helium']]],
  [
    'Gemini 4',
    [
      ['4 Carbon', 'gemini-4-carbon'],
      ['4 Neon', 'gemini-4-neon'],
      ['4 Hydrogen', 'gemini-4-hydrogen'],
      ['4 Argon', 'gemini-4-argon'],
    ],
  ],
  [
    'Gemini 3.x',
    [
      ['3.5 Flash Lite', 'gemini-3.5-flash-lite'],
      ['3.1 Flash Lite', 'gemini-3.1-flash-lite'],
      ['3.8 Flash', 'gemini-3.8-flash'],
      ['3.7 Flash', 'gemini-3.7-flash'],
      ['3.6 Flash', 'gemini-3.6-flash'],
      ['3.5 Flash', 'gemini-3.5-flash'],
      ['3.0 Flash (Preview)', 'gemini-3-flash-preview'],
      ['3.1 Pro (Preview)', 'gemini-3.1-pro-preview'],
    ],
  ],
  [
    'Gemini 2.5',
    [
      ['2.5 Pro', 'gemini-2.5-pro'],
      ['2.5 Flash', 'gemini-2.5-flash'],
      ['2.5 Flash Lite', 'gemini-2.5-flash-lite'],
    ],
  ],
];

/** Each provider's models. An Antigravity sign-in's account may have only some of its catalog. */
const MODELS: Record<Provider, (credential?: Pick<Credential, 'models'> | null) => OptionGroup[]> = {
  gemini: () => GEMINI,
  firebase: () => GEMINI,
  deepseek: () => [
    [
      'DeepSeek V4',
      [
        ['V4 Flash', 'deepseek-v4-flash'],
        ['V4 Pro', 'deepseek-v4-pro'],
      ],
    ],
  ],
  anthropic: () => [
    [
      'Claude',
      [
        ['Fable 5.2', 'claude-fable-5-2'],
        ['Opus 5.5', 'claude-opus-5-5'],
        ['Sonnet 5.5', 'claude-sonnet-5-5'],
        ['Haiku 5.5', 'claude-haiku-5-5'],
      ],
    ],
  ],
  openrouter: () => [
    [
      'OpenRouter',
      [
        ['Auto Router', 'openrouter/auto'],
        ['Free Models Router', 'openrouter/free'],
      ],
    ],
    [
      'Google',
      [
        ['Gemini Helium', 'google/gemini-helium'],
        ['Gemini 4 Carbon', 'google/gemini-4-carbon'],
        ['Gemini 4 Neon', 'google/gemini-4-neon'],
        ['Gemini 4 Hydrogen', 'google/gemini-4-hydrogen'],
        ['Gemini 4 Argon', 'google/gemini-4-argon'],
        ['Gemini 3.8 Flash', 'google/gemini-3.8-flash'],
        ['Gemini 3.7 Flash', 'google/gemini-3.7-flash'],
        ['Gemini 3.5 Flash Lite', 'google/gemini-3.5-flash-lite'],
        ['Gemini 3.1 Pro (Preview)', 'google/gemini-3.1-pro-preview'],
        ['Gemini 3.1 Flash Lite', 'google/gemini-3.1-flash-lite'],
        ['Gemini 3.0 Flash (Preview)', 'google/gemini-3-flash-preview'],
      ],
    ],
    [
      'Anthropic',
      [
        ['Claude Fable 5.2', 'anthropic/claude-fable-5.2'],
        ['Claude Opus 5.5', 'anthropic/claude-opus-5.5'],
        ['Claude Sonnet 5.5', 'anthropic/claude-sonnet-5.5'],
        ['Claude Haiku 5.5', 'anthropic/claude-haiku-5.5'],
      ],
    ],
    [
      'OpenAI',
      [
        ['GPT-6.3 Astra', 'openai/gpt-6.3-astra'],
        ['GPT-6.2 Astra', 'openai/gpt-6.2-astra'],
        ['GPT-6.2 Sol', 'openai/gpt-6.2-sol'],
        ['GPT-6.1 Terra', 'openai/gpt-6.1-terra'],
        ['GPT-6 Luna', 'openai/gpt-6-luna'],
      ],
    ],
    [
      'DeepSeek',
      [
        ['DeepSeek V4.1 Flash', 'deepseek/deepseek-v4.1-flash'],
        ['DeepSeek V4 Flash', 'deepseek/deepseek-v4-flash'],
        ['DeepSeek V4 Pro', 'deepseek/deepseek-v4-pro'],
      ],
    ],
  ],
  // An OpenAI-compatible server serves whatever its owner set up: the user types the name.
  openai: () => [],
  codex: () => [['ChatGPT (Codex)', CODEX_MODELS]],
  antigravity: (credential) => [['Google Antigravity', antigravityModels(credential)]],
};

const DEFAULT_MODEL: Record<Provider, string> = {
  gemini: 'gemini-3-flash-preview',
  firebase: 'gemini-3-flash-preview',
  deepseek: 'deepseek-v4-flash',
  anthropic: 'claude-haiku-5-5',
  openrouter: 'google/gemini-3-flash-preview',
  openai: '',
  codex: CODEX_DEFAULT_MODEL,
  antigravity: ANTIGRAVITY_DEFAULT_MODEL,
};

/**
 * The models a provider offers, grouped under headings: those the chosen credential can call, or
 * all of the provider's without one, followed by any custom models the user added for that
 * provider. Empty for a provider that takes a typed name and has no custom models.
 */
export function providerModels(
  provider: Provider,
  credential?: Pick<Credential, 'models'> | null,
  customModels: readonly CustomModel[] = [],
): OptionGroup[] {
  const builtIn = MODELS[provider](credential);
  const seen = new Set(builtIn.flatMap(([, options]) => options.map(([, id]) => id)));
  const custom: Option[] = [];
  for (const entry of customModels) {
    // Firebase AI Logic calls Gemini's models, so Gemini custom models apply to Firebase too.
    const matches = entry.provider === provider || (provider === 'firebase' && entry.provider === 'gemini');
    if (!matches || !entry.model || seen.has(entry.model)) continue;
    seen.add(entry.model);
    custom.push([customModelLabel(entry), entry.model]);
  }
  return custom.length ? [...builtIn, ['사용자 정의', custom]] : builtIn;
}

/** The names of every model of a provider, built-in and custom, whichever credential calls it. */
export function providerModelIds(provider: Provider, customModels: readonly CustomModel[] = []): string[] {
  return providerModels(provider, undefined, customModels).flatMap(([, options]) => options.map(([, id]) => id));
}

/** The model a call asks when it names none: the provider's fast one. '' for a provider that has no default. */
export function defaultModel(provider: Provider): string {
  return DEFAULT_MODEL[provider];
}
