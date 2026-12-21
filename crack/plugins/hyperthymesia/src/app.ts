// The plugin assembled on its database, so the same assembly runs on the device (index.tsx) and on
// a database in memory in tests.
import type { RoomChoice } from './api.ts';
import { type Composer, createComposer } from './compose/composer.ts';
import { createCheckLinks } from './compose/relevance.ts';
import { type Continuity, createContinuity } from './check/continuity.ts';
import type { Preview } from './compose/preview.ts';
import { createDelivery, type Delivery } from './deliver/delivery.ts';
import type { CloudEncoder } from './embed/cloud.ts';
import { createSemantic, type EncoderHost, type Semantic } from './embed/semantic.ts';
import { createLearner, type Learner } from './learn/learner.ts';
import type { ChatNotice } from './platform/crack.ts';
import type { HistoryReader } from './platform/history.ts';
import { createRoomChoices, everyRoomChoices, type RoomChoices } from './room/choice.ts';
import { type Consents, createConsents } from './room/consent.ts';
import { createDecider, type Decider } from './room/decider.ts';
import {
  type Chosen,
  decidable,
  type Destinations,
  destinationsOf,
  featureRef,
  featuresOf,
  type FeatureWords,
} from './room/destinations.ts';
import { createLearning, type Learning } from './room/learning.ts';
import { type ChatReader, createSessions, type Sessions } from './room/session.ts';
import { createDeliveryLog, type DeliveryLog } from './store/delivery.ts';
import {
  exportMemories,
  type FileBinary,
  importMemories,
  type MemoryFile,
  readMemoryFile,
  writeMemoryFile,
} from './store/backup.ts';
import { type Changelog, readChangelog } from './store/changelog.ts';
import { type Amendment, type Cited, createFacts, type PlayerCause } from './store/facts.ts';
import {
  type Collection,
  createGraph,
  type Graph,
  isStaleHead,
  type RuleDraft,
} from './store/graph.ts';
import { openStore } from './store/open.ts';
import { sweep } from './store/sweep.ts';
import { recallCheck, replyCheck, replyRecall, rerollOptOut } from './schema.ts';
import { prepareView, type RoomView } from './store/view.ts';
import { type Ai, type AiFeature, aiHelpers } from '../../ai/src/api.ts';
import type { UserFiles } from '../../lib/user-files.ts';
import { errorMessage } from '../../lib/util.ts';

export interface App {
  /** Resolves once the database can be used. Rejects when it cannot, and then nothing is stored. */
  ready: Promise<void>;
  choices: RoomChoices;
  /** What the other memory plugin gets of `choices`. */
  shared: RoomChoice;
  /** Which rooms may add reminders to the messages they send. */
  consents: Consents;
  /** Which rooms turned reminders for rerolls off. */
  rerollsOff: Consents;
  /** Which rooms let a decision model judge which linked reminders a draft is about. */
  recallChecks: Consents;
  /** Which rooms also recall by the words of the story's last reply. */
  replyRecalls: Consents;
  /** Which rooms let a decision model check each finished reply against their memories. */
  replyChecks: Consents;
  /** Checks finished replies of those rooms, in the background, or undefined in an app without the ai plugin. */
  continuity?: Continuity;
  /**
   * What the room lacks for its finished replies to be checked, whatever its switch says, or null:
   * the ai plugin, or a connection with a decision model and a key.
   */
  replyCheckLacks(chatId: string): 'ai' | 'decider' | null;
  graph: Graph;
  /** What messages were sent with. */
  deliveries: DeliveryLog;
  /** Sends a message as its preview and edits it back once its reply has started. */
  delivery: Delivery;
  /** What is in memory of the chats whose composer shows. */
  sessions: Sessions;
  /** The drafts of those chats, with their picks and preview. */
  composer: Composer;
  /** Which rooms may have a model read their completed turns, and the AI connection and model they all ask. */
  learning: Learning;
  /** The AI connection every room's decision model checks ask, when the player chose one apart from the learning connection, and the decision model they ask. */
  decider: Decider;
  /**
   * The ID of the connection whose decision model the room's checks ask: the chosen one, or the one
   * the room learns with when the player chose that. Undefined when it has no decision model.
   */
  decidesWith(chatId: string): string | undefined;
  /** Where the chats that turned a feature on send their turns, drafts, memories, and replies, as the choices are now. */
  destinations(): Destinations;
  /** The features that ask an AI connection, as the choices are now, for the ai plugin's list of what uses each connection. */
  features(words: FeatureWords, settings: AiFeature['settings']): AiFeature[];
  /** Learns from the completed turns of those rooms, in the background. */
  learner: Learner;
  /** Semantic search with an encoder on the device, or undefined in an app without the runtime's bridge. */
  semantic?: Semantic;
  /** The AI connections to choose from, or undefined in an app without the ai plugin. */
  ai?: Pick<Ai, 'ready' | 'connections' | 'generate' | 'decide'>;
  /** The room's prepared view: what its pinned collections hold that it may show. */
  view(chatId: string): Promise<RoomView>;
  /** The excerpts and cues of revisions the room's view holds, to show the player. */
  cited(revisions: readonly number[]): Promise<Map<number, Cited>>;
  /**
   * Adds the player's changes to what the room learned, as one step of its chain: a rewind to an
   * earlier checkpoint takes them back with what was learned after it.
   */
  amend(chatId: string, changes: readonly Amendment[], cause: PlayerCause): Promise<void>;
  /**
   * Forgets everything the room learned and the player changed, keeping the collections it uses and
   * every switch. Other rooms, forks too, keep what they share with it. The room then learns its chat
   * from the start if it learns.
   */
  reset(chatId: string): Promise<void>;
  /** The newest `limit` steps of the room's change history, from its chain. */
  changelog(chatId: string, limit: number): Promise<Changelog>;
  /**
   * Why a send in the chat should wait for the player: a pick that cannot go out as shown, in a chat
   * whose messages carry reminders. Null when the draft may go out.
   */
  held(chatId: string): Preview['problem'];
  /**
   * What a send in the chat waits for before it goes out: the recall still pending for its draft,
   * for at most SEND_WAIT_MS. Null in a chat whose messages carry no reminders.
   */
  recalling(chatId: string): Promise<void> | null;
  /** Makes the room use the release of the collection, or with null stop using the collection. */
  pin(chatId: string, collectionId: string, release: number | null): Promise<void>;
  /**
   * Adds a release of the collection with the rule written, or with null removed. `chatId` is the
   * room the player edits from, or null outside a room: when it uses the release edited, it moves
   * to the new one. Every other room stays on the release it pinned.
   */
  edit(
    chatId: string | null,
    from: Collection,
    nodeId: string | undefined,
    rule: Omit<RuleDraft, 'nodeId'> | null,
  ): Promise<Collection>;
  /** Every room's memory as a file's text, encrypted to the password unless it is '', with the file it holds. */
  exportMemories(password?: string): Promise<{ text: string; file: MemoryFile }>;
  /** The memory file in a file's text, with the password it was encrypted to. Rejects, with why for the player, for anything else. */
  readMemories(text: string, password?: string): Promise<MemoryFile>;
  /** Gives each room and collection in the file the file's memory, and puts it in force. Resolves to the rooms that changed. */
  importMemories(file: MemoryFile): Promise<string[]>;
  /** Opens a file the player picks and saves files to the Download folder, or undefined in an app without them. */
  userFiles?: UserFiles;
  stop(): void;
}

/** How many of the newest messages a reroll reads to find the player's message it answers. */
const REROLL_READ = 6;
/** How often a pin is tried again when something else moved the room's head meanwhile. */
const PIN_ATTEMPTS = 3;

/** What the plugin reaches outside its database. Tests replace it. */
export interface Platform {
  /** True in an app without the lore injector: every room uses this plugin, and none chooses. */
  everyRoom?: boolean;
  /** Crack's chat. Without it nothing of a chat is read. */
  reader?: ChatReader;
  /** Runs `run` after `ms`. Returns the undo. */
  later?: (run: () => void, ms: number) => () => void;
  /** Edits a stored message of Crack's. Without it no message is sent with reminders. */
  edit?: (
    chatId: string,
    messageId: string,
    text: string,
  ) => Promise<{ ok: boolean; status: number; error?: string }>;
  /** Shows a message's new text in the chat on screen. */
  show?: (messageId: string, content: string) => void;
  /** Tells the player something went wrong. */
  alert?: (message: string) => void;
  /** Palace's AI connections. Without them nothing is learned from a chat. */
  ai?: Pick<Ai, 'ready' | 'connections' | 'generate' | 'decide'>;
  /** Crack's stored history of a chat. Without it nothing is learned from a chat. */
  history?: HistoryReader;
  /** Android's notification of the chats learning or being indexed, which keeps the app running while they are. Without it none shows. */
  notice?: ChatNotice;
  /** The device's encoder runtime. Without it memories are found by their words only. */
  encoder?: EncoderHost;
  /** Where encoder packs are downloaded from. */
  packsUrl?: string;
  /** The providers that encode cloud packs with the AI connections. Without it no cloud pack is offered. */
  cloud?: CloudEncoder;
  /** Records something that is no problem, such as what a model request took. */
  log?: (message: string) => void;
  /** Files the player picks and saves, and what packs them. Without them memories are not exported or imported. */
  files?: { userFiles: UserFiles; binary: FileBinary };
}

function timer(run: () => void, ms: number): () => void {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
}

export function createApp(
  db: PalaceDatabase,
  warn: (message: string) => void,
  platform: Platform = {},
): App {
  const { orm, ready } = openStore(db);
  const log = platform.log || (() => {});
  ready
    .then(() => sweep(db))
    .then(
      (swept) => {
        if (swept.checkpoints || swept.vectors)
          log(
            `Deleted ${swept.checkpoints} checkpoints no chat reaches, with ${swept.revisions} revisions, and ${swept.vectors} vectors of deleted revisions or packs`,
          );
      },
      (error: unknown) => warn(`Cannot delete what no chat reaches: ${errorMessage(error)}`),
    );
  const choices = platform.everyRoom ? everyRoomChoices() : createRoomChoices(orm, ready, warn);
  const graph = createGraph(db, orm);
  const facts = createFacts(db, orm);

  async function view(chatId: string): Promise<RoomView> {
    await ready;
    const candidates = await graph.candidates(chatId);
    return prepareView(
      chatId,
      candidates,
      await facts.attached(candidates.map((candidate) => candidate.revision)),
    );
  }

  const sessions = createSessions({ choices, prepare: view, reader: platform.reader, warn });
  const consents = createConsents(orm, ready, warn);
  const rerollsOff = createConsents(orm, ready, warn, rerollOptOut);
  const deliveries = createDeliveryLog(orm, ready, warn);
  const learning = createLearning(orm, ready, warn);
  const learner = createLearner({
    ready,
    claim: (chatId) => choices.claim(chatId, 'hyperthymesia'),
    choice: (chatId) => learning.of(chatId),
    ai: platform.ai,
    history: platform.history,
    facts,
    graph,
    additions: async (chatId) =>
      new Map((await deliveries.of(chatId)).map((record) => [record.messageId, record.addition])),
    typed: (messageId, content) => delivery.shown(messageId, content),
    known: async (chatId) => (await view(chatId)).known,
    committed: () => sessions.changed(),
    warn,
    log,
    later: platform.later || timer,
    notice: platform.notice,
  });
  const recallChecks = createConsents(orm, ready, warn, recallCheck);
  const replyRecalls = createConsents(orm, ready, warn, replyRecall);
  const decider = createDecider(orm, ready, warn);
  function decidesWith(chatId: string): string | undefined {
    const credentials = platform.ai?.connections() || [];
    return decidable(credentials, decider.credential() || learning.of(chatId)?.credential)?.id;
  }
  const checksWith = (chatId: string) =>
    recallChecks.given(chatId) ? decidesWith(chatId) : undefined;
  const { ai } = platform;
  const decisionModel = (credential: string) => {
    const model = decider.model();
    const found = ai?.connections().find((each) => each.id === credential);
    const provider = found && aiHelpers().decisionProviderOf(found.provider);
    return provider &&
      aiHelpers()
        .decisionModels(provider)
        .some(([, options]) => options.some(([, id]) => id === model))
      ? model
      : undefined;
  };
  const deciding: Pick<Ai, 'decide'> | undefined = ai && {
    decide: (state, questions, options) =>
      ai.decide(state, questions, { ...options, model: decisionModel(options.credential) }),
  };
  const semantic = platform.encoder
    ? createSemantic({
        orm,
        ready,
        host: platform.encoder,
        packsUrl: (platform.packsUrl || '').replace(/\/+$/, ''),
        cloud: platform.cloud && {
          encoder: platform.cloud,
          ready: platform.ai?.ready || Promise.resolve(),
        },
        warn,
        alert: platform.alert || warn,
        notice: platform.notice,
      })
    : undefined;
  const composer = createComposer({
    view: sessions.view,
    context: (chatId) => ({ ...sessions.context(chatId), tail: learner.tail(chatId) }),
    later: platform.later || timer,
    checks: (chatId) => checksWith(chatId) !== undefined,
    replies: (chatId) => replyRecalls.given(chatId),
    check:
      deciding &&
      createCheckLinks({
        ai: {
          decide: (state, questions, options) =>
            deciding.decide(state, questions, { ...options, feature: featureRef('links') }),
        },
        credential: checksWith,
        warn,
        log,
      }),
    near: semantic && ((chatId, entries, text) => semantic.query(chatId, entries, text)),
    hurry: semantic && (() => semantic.hurry()),
    semantic: semantic && ((chatId, entries) => semantic.ready(chatId, entries)),
    passages:
      semantic &&
      ((chatId, entries, texts, cloud) => semantic.passages(chatId, entries, texts, cloud)),
  });
  const replyChecks = createConsents(orm, ready, warn, replyCheck);
  const replyCheckLacks = (chatId: string) =>
    !ai ? 'ai' : decidesWith(chatId) === undefined ? 'decider' : null;
  const continuity =
    deciding &&
    createContinuity({
      ai: {
        decide: (state, questions, options) =>
          deciding.decide(state, questions, { ...options, feature: featureRef('replies') }),
      },
      credential: (chatId) =>
        choices.owner(chatId) === 'hyperthymesia' &&
        replyChecks.given(chatId) &&
        !replyCheckLacks(chatId)
          ? decidesWith(chatId)
          : undefined,
      near: semantic && ((chatId, entries, texts) => semantic.passages(chatId, entries, texts)),
      view: sessions.view,
      tail: (chatId) => learner.tail(chatId),
      warn,
      log: platform.log || (() => {}),
    });
  const { edit, reader } = platform;
  const reminds = (chatId: string) =>
    choices.owner(chatId) === 'hyperthymesia' && edit !== undefined && consents.given(chatId);
  const delivery = createDelivery({
    ours: (chatId) => choices.owner(chatId) === 'hyperthymesia',
    claim: (chatId) => choices.claim(chatId, 'hyperthymesia'),
    consented: (chatId) => edit !== undefined && consents.given(chatId),
    rerolls: (chatId) => !rerollsOff.given(chatId),
    composer,
    log: deliveries,
    answered(chatId) {
      const recent = sessions.context(chatId).recent || [];
      return recent.length > 0 && recent[recent.length - 1].role === 'assistant';
    },
    recent: (chatId) => (reader ? reader.recent(chatId, REROLL_READ) : Promise.resolve([])),
    edit: (chatId, messageId, text) =>
      edit ? edit(chatId, messageId, text) : Promise.resolve({ ok: false, status: 0 }),
    show: platform.show || (() => {}),
    alert: platform.alert || warn,
    warn,
  });
  const unwatchSessions = sessions.onChange((chatId) => {
    const held = sessions.view(chatId);
    if (held) semantic?.index(chatId, held.entries);
    composer.refresh(chatId);
    learner.enter(chatId);
  });
  const unwatchSemantic = semantic?.onIndexed((chatId) => composer.refresh(chatId));
  const unwatchLearning = learning.onChange((chatId) => {
    composer.refresh(chatId);
    if (chatId === null) return learner.restart();
    learner.close(chatId);
    if (learning.of(chatId)) void learner.wake(chatId);
  });
  const unwatchRecallChecks = recallChecks.onChange(() => composer.refresh(null));
  const unwatchReplyRecalls = replyRecalls.onChange(() => composer.refresh(null));
  const unwatchReplyChecks = replyChecks.onChange(() => continuity?.close(null));
  const unwatchDecider = decider.onChange(() => {
    composer.refresh(null);
    continuity?.close(null);
  });
  // A room that switched away keeps its graph and loses what its composer held.
  const unwatchChoices = choices.onChange((chatId) => {
    if (chatId === null || choices.owner(chatId) === 'hyperthymesia') return;
    sessions.close(chatId);
    semantic?.close(chatId);
    composer.close(chatId);
    learner.close(chatId);
    continuity?.close(chatId);
  });

  const chosen = (): Chosen => ({
    credentials: platform.ai?.connections() || [],
    learn: learning.model(),
    decider: decider.credential(),
    decisionModel: decider.model(),
    semantic: semantic?.state(),
  });

  async function pin(chatId: string, collectionId: string, release: number | null): Promise<void> {
    await ready;
    for (let attempt = 1; ; attempt++) {
      const pinned = (await graph.pins(chatId)).get(collectionId) ?? null;
      if (pinned === release) return;
      try {
        await graph.pin(chatId, await graph.room(chatId), collectionId, release);
        sessions.changed();
        return;
      } catch (error) {
        if (!isStaleHead(error) || attempt >= PIN_ATTEMPTS) throw error;
      }
    }
  }

  async function amend(
    chatId: string,
    changes: readonly Amendment[],
    cause: PlayerCause,
  ): Promise<void> {
    await ready;
    for (let attempt = 1; ; attempt++) {
      const head = await graph.room(chatId);
      if (!head) throw new Error(`Room ${chatId} has nothing to change`);
      try {
        await facts.amend(chatId, head, changes, cause);
        sessions.changed();
        return;
      } catch (error) {
        if (!isStaleHead(error) || attempt >= PIN_ATTEMPTS) throw error;
      }
    }
  }

  async function reset(chatId: string): Promise<void> {
    await ready;
    learner.close(chatId);
    for (let attempt = 1; ; attempt++) {
      try {
        await graph.reset(chatId, await graph.room(chatId));
        break;
      } catch (error) {
        if (!isStaleHead(error) || attempt >= PIN_ATTEMPTS) throw error;
      }
    }
    sessions.changed();
    if (learning.of(chatId)) void learner.wake(chatId);
  }

  function binaryOf(): FileBinary {
    if (!platform.files) throw new Error('No files in this app');
    return platform.files.binary;
  }

  return {
    ready,
    choices,
    shared: {
      loaded: choices.loaded,
      owner: choices.owner,
      claim: choices.claim,
      onChange: choices.onChange,
    },
    consents,
    rerollsOff,
    recallChecks,
    replyRecalls,
    replyChecks,
    continuity,
    replyCheckLacks,
    graph,
    deliveries,
    delivery,
    sessions,
    composer,
    learning,
    decider,
    decidesWith,
    destinations: () => destinationsOf(chosen()),
    features: (words, settings) => featuresOf(chosen(), words, settings),
    learner,
    semantic,
    ai: platform.ai,
    view,
    cited: (revisions) => facts.cited(revisions),
    amend,
    reset,
    async changelog(chatId, limit) {
      await ready;
      return readChangelog(
        { graph, attached: (revisions) => facts.attached(revisions) },
        chatId,
        limit,
      );
    },
    held: (chatId) => (reminds(chatId) ? (composer.state(chatId).preview?.problem ?? null) : null),
    recalling: (chatId) => (reminds(chatId) ? composer.recalled(chatId) : null),
    pin,
    async edit(chatId, from, nodeId, rule) {
      await ready;
      const next = rule
        ? await graph.putRule(from, { ...rule, nodeId })
        : nodeId
          ? await graph.removeRule(from, nodeId)
          : from;
      if (chatId !== null && (await graph.pins(chatId)).get(from.id) === from.head)
        await pin(chatId, from.id, next.head);
      return next;
    },
    async exportMemories(password) {
      await ready;
      const file = await exportMemories(orm);
      return { text: await writeMemoryFile(binaryOf(), file, password), file };
    },
    readMemories: (text, password) => readMemoryFile(binaryOf(), text, password),
    async importMemories(file) {
      await ready;
      const rooms = await importMemories(orm, file);
      sessions.changed();
      learner.restart();
      return rooms;
    },
    userFiles: platform.files?.userFiles,
    stop() {
      unwatchSessions();
      unwatchSemantic?.();
      unwatchLearning();
      unwatchRecallChecks();
      unwatchReplyRecalls();
      unwatchReplyChecks();
      continuity?.close(null);
      unwatchDecider();
      unwatchChoices();
      choices.stop();
    },
  };
}
