// How the characters who are in the scene speak to each other goes with a message in a space of its
// own, apart from what the draft recalls and from the standing list. Crack's model forgets how someone
// spoke once they left the story for a while, so it is needed whenever they are there, whatever the
// message says, and it is no use while they are away.
//
// When all of it fits in the space, all of it goes and nothing is asked. Otherwise a decision model
// tells who is in the scene once a reply is there, by the chat's newest messages (scene.ts). All that is
// of the scene goes, also beyond the space, and what is left of the space takes the others, first those
// the draft recalls (recall.ts), which is how someone the player brings back speaks as before.
//
// Nothing waits for an answer. Until it is there, and when it fails, what fits goes.
import type { NoulQuestion } from '../../../ai/src/api.ts';
import type { Entry, RoomView } from '../store/view.ts';
import { size } from './preview.ts';
import { statement } from './recall.ts';
import type { Turn } from './recall.ts';
import { createSceneAnswers } from './scene.ts';
import type { SceneAnswers, SceneDeps } from './scene.ts';
import renderQuestion from './speech.hbs';

/** The probability from which two characters count as in the scene. */
const PRESENT = 0.5;

const question = (entry: Entry): NoulQuestion => ({
  instructions: renderQuestion({ memory: statement(entry) }),
  criteria: {
    true: 'Both the one who speaks and the one spoken to are in the current scene, also when the chat does not name them, or the next reply is about to bring them together.',
    false: 'One of the two is absent, and nothing in the chat brings them into the next reply.',
  },
});

/** How the room's characters speak to each other, as it goes with one message. */
export interface Speaking {
  /** Of those in the scene, surest first: all of it goes. */
  present: ReadonlyArray<Entry>;
  /** Of the others, which get what is left of the space. */
  others: ReadonlyArray<Entry>;
}

export interface SpeechScenes extends Pick<SceneAnswers, 'close' | 'onChange'> {
  /** Something of the chat is newly in memory: asks who is in the scene after its newest reply, unless it was asked. */
  read(chatId: string, view: RoomView, recent: ReadonlyArray<Turn>): void;
  /** What goes with a message after `recent`, or after the reply last read while the messages are not known. */
  of(chatId: string, view: RoomView, recent: ReadonlyArray<Turn> | null): Speaking;
}

interface SpeechDeps extends SceneDeps {
  /** How many code points of how the characters speak go with a message whoever is in the scene. */
  limit(): number;
}

export function createSpeechScenes(deps: SpeechDeps): SpeechScenes {
  const answers = createSceneAnswers(deps, {
    question,
    about: (chatId) => `Who is in the scene of chat ${chatId}`,
    failed: (chatId) =>
      `Cannot tell who is in the scene of chat ${chatId}, so how its characters speak goes as far as it fits`,
    cancelsUnneeded: true,
  });
  return {
    read(chatId, view, recent) {
      const fits = size(view.speech.map(statement).join('\n')) <= deps.limit();
      answers.read(chatId, fits ? [] : view.speech, recent);
    },
    of(chatId, view, recent) {
      const known = answers.of(chatId, recent);
      const chance = (entry: Entry) => known?.get(entry.revision) ?? 0;
      const present = view.speech
        .filter((entry) => chance(entry) >= PRESENT)
        .sort((a, b) => chance(b) - chance(a));
      return { present, others: view.speech.filter((entry) => !present.includes(entry)) };
    },
    close: answers.close,
    onChange: answers.onChange,
  };
}
