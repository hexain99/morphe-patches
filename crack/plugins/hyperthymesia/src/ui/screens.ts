// The plugin's screens, in Crack's navigator. A room's screen holds what is about one chat: whether it
// uses the plugin, how far it has learned, and pages for what it remembers and the collections it
// uses. The shared screen holds what every chat has in common: whether chats use the plugin unless
// switched, the AI connections they learn with and check with, and pages for how they find memories,
// the collections, the memories of each chat with the file that carries them, and what has a good
// default. Each reads what it shows from the database when it opens and when it comes back on top, so
// it shows what the screens above it changed.
import type { App } from '../app.ts';
import type { AiFeature } from '../../../ai/src/api.ts';
import { SHARED_TITLE, SAME_AS_LEARNING, ADVANCED_TITLE, SENT_LABELS, FEATURES } from './words.ts';
import { roomScreen } from './screens/room.tsx';
import { sharedScreen } from './screens/shared.tsx';
import { advancedScreen } from './screens/advanced.tsx';
import { memoryScreen } from './screens/memory.tsx';
import { semanticScreen } from './screens/semantic.tsx';
import { wikiScreen } from './screens/wiki.tsx';
import { promptScreen } from './screens/prompt.tsx';
import { storedChatsScreen } from './screens/stored-chats.tsx';
import { collectionScreen, ruleScreen } from './screens/collection.tsx';
import { collectionsScreen } from './screens/collections.tsx';
import { memoryEditScreen } from './screens/memory-edit.tsx';
import { askScreen } from './screens/ask.tsx';

/** The features that ask an AI connection, in this screen's words, with the page where the player chooses their connections. It opens without a chat. */
export const aiFeatures = (app: App): Array<AiFeature> => {
  const place = `앱 설정 > ${SHARED_TITLE}`;
  return app
    .features(
      {
        features: FEATURES,
        data: SENT_LABELS,
        sameAsLearning: SAME_AS_LEARNING,
      },
      { place, open: () => sharedScreen.open({ app }) },
    )
    .map((feature) =>
      feature.id === 'rewrite'
        ? {
            ...feature,
            settings: {
              place: `${place} > ${ADVANCED_TITLE}`,
              open: () => advancedScreen.open({ app }),
            },
          }
        : feature,
    );
};

/** Adds the screens to Crack's navigator. Returns the undo. */
export function registerScreens(): () => void {
  const undo = [
    roomScreen.register(),
    sharedScreen.register(),
    promptScreen.register(),
    storedChatsScreen.register(),
    semanticScreen.register(),
    advancedScreen.register(),
    memoryScreen.register(),
    askScreen.register(),
    memoryEditScreen.register(),
    collectionsScreen.register(),
    collectionScreen.register(),
    ruleScreen.register(),
    wikiScreen.register(),
  ];
  return () => undo.forEach((each) => each());
}

/** Opens the room's screen for the chat. */
export const openRoom = (app: App, chatId: string): void => roomScreen.open({ app, chatId });

/** Opens the chat's change history at one step. */
export const openChange = (app: App, chatId: string, checkpoint: number): void =>
  memoryScreen.open({ app, chatId, tab: 'changes', step: checkpoint });

/** Opens the screen of what every chat shares. */
export const openShared = (app: App): void => sharedScreen.open({ app });
