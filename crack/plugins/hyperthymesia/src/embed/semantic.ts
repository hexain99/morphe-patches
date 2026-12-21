// Finding memories by semantic search, with an encoder that runs on the device. The player downloads an
// encoder pack, which every room can then use, and each room chooses its own pack or none. A room's
// entries are encoded in the background with its pack, as its view is prepared, and their vectors
// kept in the database by pack and the text encoded, so entries that say the same share one and an
// entry restored or imported with the text it had is not encoded again. An entry that was edited,
// removed, or rewound away is simply no longer among the entries compared. Only a view's entries
// are ever encoded, so nothing the view left out can be found this way. The runtime holds one pack
// at a time: the one the room being encoded for chose.
// While a room's entries are encoded, how far they are is in the state for the composer and the
// pages to show, and in an Android notification that keeps the app running until nothing is left
// to encode. A pack that fails to encode waits for the room's next view, choice, or a retry,
// and its error clears once it encodes again.
//
// A draft is encoded on the device too, after it has rested, and compared in memory. Nothing here
// touches the network except the download the player asks for, and a cloud pack: a room that chose
// one sends its entries, and each draft that rested longer, to the provider of the player's AI
// connection, without anything waiting on the answer.
import type { BatchItem } from 'drizzle-orm/batch';
import { and, eq, inArray, like, sql } from 'drizzle-orm/sql';
import { encoderChoice, revision, setting, sharedVector, vectorRef } from '../schema.ts';
import type { Entry } from '../store/view.ts';
import type { CloudEncoder, Side } from './cloud.ts';
import { type Pack, PACKS, passage, spaceOf } from './packs.ts';
import { digest, dot, pack as packVector, unit, unpack } from './vector.ts';
import type { BackgroundHold } from '../../../lib/background.ts';
import type { Orm } from '../../../lib/database.ts';
import type { ChatNotice } from '../platform/crack.ts';
import { errorMessage } from '../../../lib/util.ts';

/** The device's encoder runtime. Every call rejects when it fails. */
export interface EncoderHost {
  /** Whether the app carries the runtime at all. */
  available(): Promise<boolean>;
  /** The pack's whole files on the device, by name, with their sizes. */
  files(pack: string): Promise<Record<string, number>>;
  /** Fetches the file and keeps it only when it has the SHA-256. */
  download(url: string, pack: string, file: string, sha256: string): Promise<void>;
  progress(pack: string, file: string): Promise<{ done: number; total: number } | null>;
  cancel(pack: string, file: string): Promise<void>;
  remove(pack: string): Promise<void>;
  /** Makes the pack the one loaded, in place of any other. */
  load(pack: string): Promise<void>;
  unload(): Promise<void>;
  /** Rejects when the pack is not the one loaded. */
  embed(pack: string, text: string): Promise<number[]>;
}

/** An entry a draft is semantically close to, with their cosine. */
export interface SemanticMatch {
  revision: number;
  score: number;
}

export interface PackState {
  pack: Pack;
  installed: boolean;
  /** How many bytes of the pack have arrived, while it downloads. */
  downloading: number | null;
  /** Why the last download failed, or why the pack could not encode. */
  error?: string;
  /** For a cloud pack, what the AI connections lack to reach its provider, or ''. */
  missing?: string;
  /** For a cloud pack, the ID of the AI connection the player chose to send it on, or '' before they chose one. */
  credential?: string;
}

/** How far a room's entries are in getting vectors of its pack. */
export interface IndexProgress {
  pack: string;
  /** The entries of the room's view that have a vector of the pack. */
  done: number;
  total: number;
}

export interface SemanticState {
  /** Whether the app has the runtime for the packs on the device. Null until that is known. */
  available: boolean | null;
  /** Whether packs can be downloaded: the build names where from. */
  source: boolean;
  packs: readonly PackState[];
  /** The pack each room chose, by chat ID. A room without one finds memories by their words only. */
  chosen: ReadonlyMap<string, string>;
  /** The rooms whose entries are being given vectors now, by chat ID. */
  indexing: ReadonlyMap<string, IndexProgress>;
}

export interface Semantic {
  /** The same object until something changes. */
  state(): SemanticState;
  onChange(listener: () => void): () => void;
  download(packId: string): Promise<void>;
  cancel(packId: string): void;
  /** Deletes the pack's files. Every room that chose it goes back to none. */
  remove(packId: string): Promise<void>;
  /** Stores the pack as the room's, in place of any other, or with null turns its semantic search off. Rejects when it cannot be stored. */
  choose(chatId: string, packId: string | null): Promise<void>;
  /** The room's entries, as its view now holds them: those without a vector of the room's pack get one in the background. */
  index(chatId: string, entries: readonly Entry[]): void;
  /** Stores the AI connection a cloud pack is sent on, by its ID, for every room. Rejects when it cannot be stored. */
  connect(packId: string, credential: string): Promise<void>;
  /** Clears the pack's error and gives vectors again to the rooms that chose it. */
  retry(packId: string): void;
  /** Forgets the room's entries. Its choice stays. */
  close(chatId: string): void;
  /**
   * Whether the room finds memories by semantic search alone now: its pack is here, a cloud pack
   * with its AI connection, it has not failed to encode, and every one of the entries has its vector.
   */
  ready(chatId: string, entries: readonly Entry[]): boolean;
  /**
   * The entries semantically nearest the text by the room's pack and close enough to be recalled for
   * it alone, nearest first, at most eight. Null when the room chose none, or when a newer text was
   * asked about meanwhile. Rejects when the text cannot be encoded.
   */
  query(chatId: string, entries: readonly Entry[], text: string): Promise<SemanticMatch[] | null>;
  /**
   * For each text, the room's entries semantically close enough to it, nearest first, by the room's
   * pack. Unlike `query` it takes the place of no draft that is being asked about. A cloud pack is
   * sent the texts only with `cloud`, for the player's own message; it is never sent a reply. Null
   * when the room chose no pack, or a cloud pack without `cloud`, or when the pack cannot encode.
   */
  passages(
    chatId: string,
    entries: readonly Entry[],
    texts: readonly string[],
    cloud?: boolean,
  ): Promise<SemanticMatch[][] | null>;
  /** Sends the draft a cloud pack holds while it rests now. */
  hurry(): void;
  /** Calls back with the room whose entries got vectors, or whose pack changed. */
  onIndexed(listener: (chatId: string) => void): () => void;
}

export interface SemanticDeps {
  orm: Orm;
  ready: Promise<void>;
  host: EncoderHost;
  /** Where packs are fetched from, without a closing slash, or '' when the build names no place. */
  packsUrl: string;
  /** The providers that encode cloud packs, once the AI connections are loaded. Without it there are no cloud packs. */
  cloud?: { encoder: CloudEncoder; ready: Promise<void> };
  warn(message: string): void;
  /** Tells the player why a pack could not download or encode. */
  alert(message: string): void;
  /**
   * Shows the room being encoded in a notification, which keeps the app running until nothing is
   * left to encode. Without it no notification shows.
   */
  notice?: ChatNotice;
}

const NEAREST = 8;
const PROGRESS_MS = 700;
/** How long a draft rests before a cloud pack sends it, so typing sends few. */
export const CLOUD_REST_MS = 800;
/** The most entries one call to a provider encodes. */
const CLOUD_BATCH = 32;
/** The `setting` that holds the AI connection a cloud pack is sent on, after the pack's ID. */
const CONNECTION = 'embed.credential.';
/** The title of the notification Android shows while a room's entries are encoded. */
const NOTICE_TITLE = '의미 검색 준비 중';

export function createSemantic(deps: SemanticDeps): Semantic {
  const { orm, host } = deps;
  const listeners = new Set<() => void>();
  const indexed = new Set<(chatId: string) => void>();
  const offered = PACKS.filter((pack) => !pack.cloud || deps.cloud);
  let state: SemanticState = {
    available: null,
    source: !!deps.packsUrl,
    packs: offered.map((pack) => ({ pack, installed: false, downloading: null })),
    chosen: new Map(),
    indexing: new Map(),
  };
  /** The pack the runtime holds. */
  let held: string | null = null;
  /** The packs whose download the player stopped, which is not a failure to report. */
  const cancelled = new Set<string>();
  /** What the runtime was asked to do, in order: it holds one pack, so a load must not come between another pack's texts. */
  let line: Promise<unknown> = Promise.resolve();
  /** The vectors in memory, by space and revision. */
  const vectors = new Map<string, Map<number, Float32Array>>();
  /** The entries of the rooms that are open. */
  const rooms = new Map<string, readonly Entry[]>();
  let working = false;
  /** The packs that failed to encode: their rooms wait for the next view, choice, or retry. */
  const failed = new Set<string>();
  /** The newest text asked about while another is being encoded. */
  let waiting: { run: () => void; drop: () => void } | null = null;
  let asking = false;
  /** The draft a cloud pack is waiting to send, while it rests: drops it, or sends it now. */
  let resting: { drop: () => void; send: () => void } | null = null;
  /** The AI connection the player chose for each cloud pack, by pack ID. */
  let connections = new Map<string, string>();

  const publish = (next: Partial<SemanticState>) => {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  };
  const patch = (packId: string, next: Partial<PackState>) =>
    publish({
      packs: state.packs.map((each) => (each.pack.id === packId ? { ...each, ...next } : each)),
    });
  const find = (packId: string | null | undefined) => offered.find((pack) => pack.id === packId);
  /** The pack the room finds by, when its files are here. */
  const packOf = (chatId: string) =>
    state.packs.find((each) => each.installed && each.pack.id === state.chosen.get(chatId))?.pack;
  const progress = (chatId: string, next: IndexProgress | null) => {
    if (next) notify(chatId, next);
    const indexing = new Map(state.indexing);
    if (next) indexing.set(chatId, next);
    else if (!indexing.delete(chatId)) return;
    publish({ indexing });
  };

  /** Holds the app running while `work` encodes, and what its notification shows. */
  let hold: BackgroundHold | null = null;
  let shown: { chatId: string; done: number; total: number } | null = null;
  const names = new Map<string, string>();

  /** Shows the room being encoded: its name and how many of its entries have vectors, as text and a bar. A tap opens its chat. */
  function notify(chatId: string, { done, total }: { done: number; total: number }): void {
    const { notice } = deps;
    if (!notice) return;
    hold ??= notice.keepRunning(NOTICE_TITLE);
    if (shown?.chatId !== chatId) {
      const current = hold;
      void notice.link(chatId).then((url) => {
        if (url && hold === current && shown?.chatId === chatId) current.link(url);
      });
    }
    shown = { chatId, done, total };
    if (!names.has(chatId)) {
      names.set(chatId, '');
      void notice.title(chatId).then((name) => {
        names.set(chatId, name);
        if (hold && shown?.chatId === chatId) notify(chatId, shown);
      });
    }
    hold.progress(`${names.get(chatId) || '채팅'} · ${done}/${total}`, done, total);
  }
  const spaceVectors = (space: string) =>
    vectors.get(space) || vectors.set(space, new Map()).get(space)!;

  /** Why a cloud pack cannot encode now, or ''. */
  const missing = (pack: Pack) =>
    pack.cloud && deps.cloud
      ? deps.cloud.encoder.missing(pack.cloud, connections.get(pack.id))
      : '';
  /** What a cloud pack's state says of its connection. */
  const reach = (pack: Pack): Partial<PackState> =>
    pack.cloud && deps.cloud
      ? {
          installed: !missing(pack),
          missing: missing(pack),
          credential: connections.get(pack.id) || '',
        }
      : {};

  async function installed(pack: Pack): Promise<boolean> {
    if (pack.cloud) return !missing(pack);
    const files = await host.files(pack.id);
    return pack.files.every((file) => files[file.name] === file.bytes);
  }

  const started = (async () => {
    const available = await host.available().catch(() => false);
    await deps.cloud?.ready.catch(() => {});
    await deps.ready;
    const stored = await orm
      .select()
      .from(setting)
      .where(like(setting.name, `${CONNECTION}%`));
    connections = new Map(stored.map((row) => [row.name.slice(CONNECTION.length), row.value]));
    const present = await Promise.all(
      offered.map((pack) =>
        available || pack.cloud ? installed(pack).catch(() => false) : Promise.resolve(false),
      ),
    );
    const rows = await orm.select().from(encoderChoice);
    publish({
      available,
      packs: state.packs.map((each, at) => ({
        ...each,
        installed: present[at],
        ...reach(each.pack),
      })),
      chosen: new Map(rows.map((row) => [row.chatId, row.pack])),
    });
  })().catch((error: unknown) => {
    deps.warn(`Cannot start semantic search: ${errorMessage(error)}`);
    publish({ available: false });
  });

  /** Runs `use` once the runtime has done what it was asked before. */
  function queue<T>(use: () => Promise<T>): Promise<T> {
    const done = line.then(use);
    line = done.catch(() => {});
    return done;
  }

  /** Encodes texts with the pack: a cloud pack's at once and together, a device pack's one at a time behind what the runtime was asked before. */
  async function encode(pack: Pack, texts: readonly string[], side: Side): Promise<number[][]> {
    if (pack.cloud) {
      if (!deps.cloud) throw new Error('No cloud encoder');
      return deps.cloud.encoder.embed(pack.cloud, texts, side, connections.get(pack.id));
    }
    const out: number[][] = [];
    for (const text of texts) out.push(await encodeOne(pack, text));
    return out;
  }

  function encodeOne(pack: Pack, text: string): Promise<number[]> {
    return queue(async () => {
      if (held !== pack.id) {
        held = null;
        await host.load(pack.id);
        held = pack.id;
      }
      return host.embed(pack.id, text);
    });
  }

  /** Lets go of the pack and the vectors that no open room uses. */
  function release(): void {
    const used = new Set([...rooms.keys()].flatMap((chatId) => packOf(chatId) || []));
    const spaces = new Set([...used].map(spaceOf));
    [...vectors.keys()]
      .filter((space) => !spaces.has(space))
      .forEach((space) => vectors.delete(space));
    void queue(async () => {
      if (!held || [...used].some((pack) => pack.id === held)) return;
      held = null;
      await host.unload();
    }).catch((error: unknown) => deps.warn(`Cannot unload the encoder: ${errorMessage(error)}`));
  }

  /** Gives vectors to the entries of the open rooms that have none of their room's pack, one at a time. */
  async function work(): Promise<void> {
    if (working) return;
    working = true;
    failed.clear();
    try {
      for (;;) {
        const next = [...rooms]
          .flatMap(([chatId, entries]) => {
            const pack = packOf(chatId);
            if (!pack || failed.has(pack.id)) return [];
            const known = spaceVectors(spaceOf(pack));
            const wanted = entries.filter((entry) => !known.has(entry.revision));
            return wanted.length
              ? [{ chatId, pack, entries, known, wanted, total: entries.length }]
              : [];
          })
          .shift();
        if (!next) return;
        const { chatId, pack, entries, known, wanted, total } = next;
        const space = spaceOf(pack);
        try {
          const revisions = wanted.map((entry) => entry.revision);
          const linked = await orm
            .select({ rev: vectorRef.rev, data: sharedVector.data })
            .from(vectorRef)
            .innerJoin(
              sharedVector,
              and(
                eq(sharedVector.space, vectorRef.space),
                eq(sharedVector.digest, vectorRef.digest),
              ),
            )
            .where(and(eq(vectorRef.space, space), inArray(vectorRef.rev, revisions)));
          linked.forEach((row) => {
            const vector = unpack(row.data);
            if (vector) known.set(row.rev, vector);
          });
          const left = wanted.filter((entry) => !known.has(entry.revision));
          let done = total - left.length;
          /** Whether the room still finds by this pack and has not shown other entries since, closed or not: otherwise the rest is worked out for nothing. */
          const current = () =>
            (rooms.get(chatId) ?? entries) === entries && packOf(chatId) === pack;
          // The revisions that say the same text, by its digest: they share one vector.
          const texts = new Map<string, { text: string; revs: number[] }>();
          for (const entry of left) {
            const text = passage(pack, entry);
            const key = digest(text);
            const same = texts.get(key);
            if (same) same.revs.push(entry.revision);
            else texts.set(key, { text, revs: [entry.revision] });
          }
          /** Gives the texts' vectors to the revisions that say them, those that still exist, in one transaction. */
          const share = async (
            found: readonly (readonly [key: string, data: string, vector: Float32Array])[],
          ) => {
            if (!found.length) return;
            const writes = found.flatMap(([key, data]): BatchItem<'sqlite'>[] => [
              orm.insert(sharedVector).values({ space, digest: key, data }).onConflictDoNothing(),
              orm
                .insert(vectorRef)
                .select(
                  orm
                    .select({
                      space: sql<string>`${space}`.as('space'),
                      rev: revision.id,
                      digest: sql<string>`${key}`.as('digest'),
                    })
                    .from(revision)
                    .where(inArray(revision.id, texts.get(key)!.revs)),
                )
                .onConflictDoUpdate({
                  target: [vectorRef.space, vectorRef.rev],
                  set: { digest: key },
                }),
            ]);
            await orm.batch(writes as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
            for (const [key, , vector] of found) {
              const { revs } = texts.get(key)!;
              revs.forEach((rev) => known.set(rev, vector));
              texts.delete(key);
              done += revs.length;
            }
          };
          if (texts.size) {
            const shared = await orm
              .select({ digest: sharedVector.digest, data: sharedVector.data })
              .from(sharedVector)
              .where(
                and(eq(sharedVector.space, space), inArray(sharedVector.digest, [...texts.keys()])),
              );
            await share(
              shared.flatMap((row) => {
                const vector = unpack(row.data);
                return vector ? [[row.digest, row.data, vector] as const] : [];
              }),
            );
          }
          const missed = [...texts];
          if (missed.length && current()) progress(chatId, { pack: pack.id, done, total });
          let encodedAny = false;
          for (let at = 0; at < missed.length && current(); at += pack.cloud ? CLOUD_BATCH : 1) {
            const batch = missed.slice(at, at + (pack.cloud ? CLOUD_BATCH : 1));
            const encoded = await encode(
              pack,
              batch.map(([, { text }]) => text),
              'passage',
            );
            await share(
              batch.map(([key, { revs }], i) => {
                const data = packVector(encoded[i]);
                const vector = unpack(data);
                if (!vector)
                  throw new Error(`The encoder gave no usable vector for revision ${revs[0]}`);
                return [key, data, vector] as const;
              }),
            );
            encodedAny = true;
            progress(chatId, { pack: pack.id, done, total });
          }
          if (encodedAny && state.packs.find((each) => each.pack.id === pack.id)?.error)
            patch(pack.id, { error: undefined });
          if (packOf(chatId) === pack) indexed.forEach((listener) => listener(chatId));
        } catch (error) {
          // What has no vector is still found by its words.
          failed.add(pack.id);
          deps.warn(`Cannot encode memories with ${pack.id}: ${errorMessage(error)}`);
          patch(pack.id, { error: errorMessage(error).split('\n')[0] });
          deps.alert(`${pack.title} — ${errorMessage(error).split('\n')[0]}`);
        } finally {
          progress(chatId, null);
        }
      }
    } finally {
      working = false;
      hold?.release();
      hold = shown = null;
    }
  }

  async function nearest(
    chatId: string,
    pack: Pack,
    entries: readonly Entry[],
    text: string,
  ): Promise<SemanticMatch[] | null> {
    const asked = unit((await encode(pack, [pack.queryPrefix + text], 'query'))[0]);
    if (!asked || packOf(chatId) !== pack) return null;
    return closest(pack, entries, asked);
  }

  /** The entries whose vector of the pack is close enough to the text's, nearest first. */
  function closest(pack: Pack, entries: readonly Entry[], asked: Float32Array): SemanticMatch[] {
    const known = spaceVectors(spaceOf(pack));
    return entries
      .flatMap((entry): SemanticMatch[] => {
        const vector = known.get(entry.revision);
        return vector && vector.length === asked.length
          ? [{ revision: entry.revision, score: dot(asked, vector) }]
          : [];
      })
      .filter((match) => match.score > pack.cutoff)
      .sort((a, b) => b.score - a.score)
      .slice(0, NEAREST);
  }

  /** Puts the rooms' choices in force and tells those rooms. */
  function chose(chosen: Map<string, string>, chatIds: readonly string[]): void {
    waiting?.drop();
    waiting = null;
    publish({ chosen });
    release();
    chatIds.forEach((chatId) => indexed.forEach((listener) => listener(chatId)));
    void work();
  }

  return {
    state() {
      if (state.available === null) return state;
      const packs = state.packs.map((each) => {
        const next = reach(each.pack);
        return each.pack.cloud &&
          (each.installed !== next.installed ||
            each.missing !== next.missing ||
            each.credential !== next.credential)
          ? { ...each, ...next }
          : each;
      });
      if (packs.some((each, at) => each !== state.packs[at])) state = { ...state, packs };
      return state;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async download(packId) {
      await started;
      const pack = find(packId);
      const current = state.packs.find((each) => each.pack.id === packId);
      if (!pack || pack.cloud || !current || current.downloading !== null || !deps.packsUrl) return;
      patch(packId, { downloading: 0, error: undefined });
      cancelled.delete(packId);
      let before = 0;
      let file = pack.files[0];
      let watching = true;
      const watch = () => {
        if (!watching) return;
        host.progress(packId, file.name).then(
          (progress) => {
            if (watching && progress) patch(packId, { downloading: before + progress.done });
          },
          () => {},
        );
        setTimeout(watch, PROGRESS_MS);
      };
      setTimeout(watch, PROGRESS_MS);
      try {
        const have = await host.files(packId);
        for (file of pack.files) {
          if (have[file.name] !== file.bytes)
            await host.download(
              `${deps.packsUrl}/${packId}/${file.name}`,
              packId,
              file.name,
              file.sha256,
            );
          before += file.bytes;
        }
        patch(packId, { installed: await installed(pack), downloading: null });
        void work();
      } catch (error) {
        if (cancelled.has(packId)) patch(packId, { downloading: null });
        else {
          patch(packId, { downloading: null, error: errorMessage(error).split('\n')[0] });
          deps.alert(`${pack.title} — ${errorMessage(error).split('\n')[0]}`);
        }
      } finally {
        watching = false;
      }
    },

    cancel(packId) {
      cancelled.add(packId);
      find(packId)?.files.forEach((file) => void host.cancel(packId, file.name).catch(() => {}));
    },

    async remove(packId) {
      await started;
      if (find(packId)?.cloud) return;
      const users = [...state.chosen]
        .filter(([, pack]) => pack === packId)
        .map(([chatId]) => chatId);
      await orm.delete(encoderChoice).where(eq(encoderChoice.pack, packId));
      chose(new Map([...state.chosen].filter(([, pack]) => pack !== packId)), users);
      await queue(async () => {
        if (held === packId) {
          held = null;
          await host.unload();
        }
        await host.remove(packId);
      });
      patch(packId, { installed: false, error: undefined });
    },

    async choose(chatId, packId) {
      await started;
      const pack = find(packId);
      if (pack?.cloud) patch(pack.id, reach(pack));
      if (
        (packId ?? undefined) === state.chosen.get(chatId) ||
        (packId && !(pack && state.packs.find((each) => each.pack.id === packId)?.installed))
      )
        return;
      if (pack)
        await orm
          .insert(encoderChoice)
          .values({ chatId, pack: pack.id })
          .onConflictDoUpdate({ target: encoderChoice.chatId, set: { pack: pack.id } });
      else await orm.delete(encoderChoice).where(eq(encoderChoice.chatId, chatId));
      const chosen = new Map(state.chosen);
      if (pack) chosen.set(chatId, pack.id);
      else chosen.delete(chatId);
      if (pack) patch(pack.id, { error: undefined });
      chose(chosen, [chatId]);
    },

    index(chatId, entries) {
      rooms.set(chatId, entries);
      void started.then(work);
    },

    async connect(packId, credential) {
      await started;
      const pack = find(packId);
      if (!pack?.cloud) return;
      const name = CONNECTION + pack.id;
      await orm
        .insert(setting)
        .values({ name, value: credential })
        .onConflictDoUpdate({ target: setting.name, set: { value: credential } });
      connections.set(pack.id, credential);
      failed.delete(pack.id);
      patch(pack.id, { ...reach(pack), error: undefined });
      void work();
    },

    retry(packId) {
      failed.delete(packId);
      patch(packId, { error: undefined });
      void started.then(work);
    },

    close(chatId) {
      rooms.delete(chatId);
      release();
    },

    query(chatId, entries, text) {
      const pack = packOf(chatId);
      resting?.drop();
      resting = null;
      if (!pack || !text.trim()) return Promise.resolve(null);
      if (pack.cloud) {
        return new Promise((resolve, reject) => {
          const send = () => {
            clearTimeout(id);
            resting = null;
            void ask(chatId, pack, entries, text).then(resolve, reject);
          };
          const id = setTimeout(send, CLOUD_REST_MS);
          resting = {
            drop: () => {
              clearTimeout(id);
              resolve(null);
            },
            send,
          };
        });
      }
      return ask(chatId, pack, entries, text);
    },

    ready(chatId, entries) {
      const pack = packOf(chatId);
      if (!pack || failed.has(pack.id) || missing(pack)) return false;
      const known = spaceVectors(spaceOf(pack));
      return entries.every((entry) => known.has(entry.revision));
    },

    async passages(chatId, entries, texts, cloud = false) {
      await started;
      const pack = packOf(chatId);
      if (!pack || (pack.cloud && !cloud) || failed.has(pack.id)) return null;
      try {
        const encoded = await encode(
          pack,
          texts.map((text) => pack.queryPrefix + text),
          'query',
        );
        if (packOf(chatId) !== pack) return null;
        return encoded.map((vector) => {
          const asked = unit(vector);
          return asked ? closest(pack, entries, asked) : [];
        });
      } catch (error) {
        deps.warn(`Cannot compare a text by semantic search: ${errorMessage(error)}`);
        return null;
      }
    },

    hurry: () => resting?.send(),

    onIndexed(listener) {
      indexed.add(listener);
      return () => indexed.delete(listener);
    },
  };

  /** Compares the text with the room's entries once the runtime is free, or null when a newer text was asked about meanwhile. Rejects when the text cannot be encoded. */
  function ask(
    chatId: string,
    pack: Pack,
    entries: readonly Entry[],
    text: string,
  ): Promise<SemanticMatch[] | null> {
    return new Promise((resolve, reject) => {
      const run = () => {
        asking = true;
        void nearest(chatId, pack, entries, text)
          .then(resolve, (error: unknown) => {
            deps.warn(`Cannot compare a draft by semantic search: ${errorMessage(error)}`);
            reject(error);
          })
          .then(() => {
            asking = false;
            const next = waiting;
            waiting = null;
            next?.run();
          });
      };
      if (!asking) return run();
      waiting?.drop();
      waiting = { run, drop: () => resolve(null) };
    });
  }
}
