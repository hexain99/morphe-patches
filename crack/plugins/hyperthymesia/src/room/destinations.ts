// Where the plugin's features send what they send: the AI connections that get completed turns,
// drafts, memories, and replies, worked out from the stored choices the way the features work them
// out, for the player to read in one place. A feature sends only from the chats that turned it on,
// and everything else stays on the device.
import type { Credential } from '../../../ai/src/credentials.ts';
import { decisionModels, decisionProviderOf, defaultDecisionModel } from '../../../ai/src/decide.ts';
import type { SemanticState } from '../embed/semantic.ts';
import type { LearnModel } from './learning.ts';

/**
 * What sends: learning from completed turns, the check of linked reminders, the check of finished
 * replies, either check for the memories both send, or a cloud encoder pack.
 */
export type Feature = 'learn' | 'links' | 'replies' | 'checks' | 'semantic';

export interface Destination {
  feature: Feature;
  credential: Credential;
  /** The model asked, or '' for the connection's default. */
  model: string;
  /** For a check the learning connection answers: only the chats that learn ask it. */
  learnersOnly?: boolean;
  /** For a cloud pack: its title, and how many chats chose it. */
  pack?: { title: string; rooms: number };
}

export interface Destinations {
  /** Completed turns: the player's messages and the replies to them. */
  turns: Destination[];
  /** What is being typed, before it is sent. */
  drafts: Destination[];
  /** What rooms remember. */
  memories: Destination[];
  /** Sentences of finished replies, with the message they answer. */
  replies: Destination[];
  /** True when rooms learn with a connection that is no longer among the AI connections, so nothing is learned. */
  learnerGone: boolean;
  /** True when the decision connection the player chose cannot answer, so nothing is checked. */
  deciderGone: boolean;
}

/** The connection with the ID, when its provider has decision models and it has a key. */
export function decidable(credentials: readonly Credential[], id: string | undefined): Credential | undefined {
  return id ? credentials.find((each) => each.id === id && decisionProviderOf(each.provider) && each.key) : undefined;
}

export function destinationsOf(chosen: { credentials: readonly Credential[]; learn: LearnModel | undefined; decider: string; decisionModel: string; semantic: SemanticState | undefined }): Destinations {
  const { credentials, learn } = chosen;
  const learner = learn && credentials.find((each) => each.id === learn.credential);
  const learning: Destination[] = learn && learner ? [{ feature: 'learn', credential: learner, model: learn.model }] : [];
  const decider = decidable(credentials, chosen.decider || learn?.credential);
  const provider = decider && decisionProviderOf(decider.provider);
  const offered = provider && decisionModels(provider).some(([, options]) => options.some(([, id]) => id === chosen.decisionModel));
  const check = (feature: Feature): Destination[] => (decider && provider ? [{ feature, credential: decider, model: offered ? chosen.decisionModel : defaultDecisionModel(provider), ...(chosen.decider ? {} : { learnersOnly: true }) }] : []);
  const rooms = [...(chosen.semantic?.chosen.values() || [])];
  const cloud = (chosen.semantic?.packs || []).flatMap(({ pack, installed, credential: id }): Destination[] => {
    const credential = credentials.find((each) => each.id === id);
    const users = rooms.filter((packId) => packId === pack.id).length;
    return pack.cloud && installed && credential && users ? [{ feature: 'semantic', credential, model: pack.cloud.model, pack: { title: pack.title, rooms: users } }] : [];
  });
  return {
    turns: learning,
    drafts: [...check('links'), ...cloud],
    memories: [...learning, ...check('checks'), ...cloud],
    replies: check('replies'),
    learnerGone: !!learn && !learner,
    deciderGone: !!chosen.decider && !decider,
  };
}
