// What several screens read of the app, as hooks, and the learning model as the ai plugin's picker takes it.
import type { App } from '../../app.ts';
import type { LearnModel } from '../../room/learning.ts';
import type { AiChoice, AiConnection, AiSelection } from '../../../../ai/src/api.ts';
import { useStored } from '../../../../lib/react.ts';
import { useLoaded, act } from './page.tsx';

/** A stored connection ID as the choice the picker shows: the connection, or none chosen yet. */
export const choiceOf = (id: string | undefined): AiChoice =>
  id ? { kind: 'explicit', id } : { kind: 'unselected' };

/** A hook: the AI connections, none until they have loaded, and whether they have. */
export function useCredentials(app: App): {
  loaded: boolean;
  credentials: ReadonlyArray<AiConnection>;
} {
  const [loaded] = useLoaded(async () => {
    await app.ai?.ready;
    return true;
  });
  return { loaded: !!loaded, credentials: (loaded && app.ai?.connections()) || [] };
}

/** A hook: the model every room learns with, kept current. */
export function useLearnModel(app: App) {
  return useStored(app.learning, () => app.learning.model());
}

/** Whether the chat uses this plugin, or undefined until that is known. */
export function useOwned(app: App, chatId: string): boolean | undefined {
  return useStored(app.choices, () => app.choices.uses(chatId));
}

export function useLearning(app: App, chatId: string) {
  const choice = useStored(app.learning, () => app.learning.choice());
  const status = useStored(app.learner, () => app.learner.status(chatId));
  return { choice, status };
}

export function useSemantic(app: App) {
  return useStored(app.semantic, () => app.semantic?.state());
}

/** What learning asks, as the picker of the ai plugin takes it. */
export const selectionOf = (chosen: LearnModel | undefined): AiSelection => ({
  connection: choiceOf(chosen?.credential),
  model: chosen?.model ?? '',
  reasoning: chosen?.reasoning ?? 'default',
  reasoningBudget: chosen?.reasoningBudget,
});

export const storeModel = (app: App, credential: string, selection: AiSelection) =>
  act(() =>
    app.learning.setModel({
      credential,
      model: selection.model,
      reasoning: selection.reasoning,
      reasoningBudget: selection.reasoningBudget,
    }),
  );
