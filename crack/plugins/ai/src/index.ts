// The Palace plugin: the credentials of the model providers, which the user enters in this plugin's
// own settings, and the requester that calls a provider with the one a call names. Plugins reach it
// with useAi() (api.ts); the patches that embed such a plugin embed this one too.
import { keepRunning } from '../../lib/background.ts';
import { pluginDocuments } from '../../lib/documents.ts';
import { migrations } from './migrations.texts.ts';
import { createAi } from './ai.ts';
import { thinkingLevel } from './antigravity.ts';
import type { Ai } from './api.ts';
import { chooseCredential, credentialGroups, credentialLabel, isProvider, missingCredential } from './credentials.ts';
import { defaultModel, providerModelIds, providerModels } from './models.ts';
import { installBatteryUi } from './battery.tsx';
import { installSettingsUi } from './ui.tsx';

palace.plugin({
  id: 'ai',
  name: 'AI connections',

  init({ db, expose, logger, onCleanup }) {
    const ai = createAi({
      documents: pluginDocuments(db, migrations),
      fetch,
      crypto: {
        randomBytes: async (count) => palace.native.base64Encode(await palace.native.randomBytes(count)),
        sha256: async (text) => palace.native.base64Encode(await palace.native.sha256(await palace.native.utf8Encode(text))),
      },
      warn: (message) => logger.warn(message),
    });
    // Other plugins get the credentials, the requester, and the helpers, not the means to change the credentials.
    const api: Ai = {
      ready: ai.ready,
      credentials: ai.credentials,
      // A model call keeps the app running, so leaving the app does not cut off the answer.
      generate(prompt, opts) {
        const hold = keepRunning('AI 응답을 기다리는 중');
        return ai.generate(prompt, opts).finally(hold.release);
      },
      decide: ai.decide,
      providerModels: (provider, credential) => providerModels(provider, credential, ai.customModels()),
      providerModelIds: (provider) => providerModelIds(provider, ai.customModels()),
      defaultModel,
      thinkingLevel,
      chooseCredential,
      credentialGroups,
      credentialLabel,
      missingCredential,
      isProvider,
    };
    expose(api);
    onCleanup(installSettingsUi(ai));
    onCleanup(installBatteryUi());
  },
});
