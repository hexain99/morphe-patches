// What a room learned from its chat, in the memory graph (schema.ts): each batch of completed turns
// adds one checkpoint to the room's chain, with the revisions the batch supports, their roles, the
// excerpts they cite, and the words they are found by. Nothing of it is ever updated. The batch, the
// release of the work's ticket, and the move of the room's head commit together or not at all.
import { and, eq, inArray } from 'drizzle-orm/sql';
import {
  type Audience,
  checkpoint,
  type CheckpointCause,
  cue,
  type CueKind,
  evidence,
  extractionWork,
  node,
  type NodeKind,
  revision,
  role,
  room,
  span,
} from '../schema.ts';
import { type RoomHead, staleHead } from './graph.ts';
import type { LearnedBatch } from '../learn/history.ts';
import type { Orm } from '../../../lib/database.ts';

/** A link of a revision to another node. `exact` pins what the target said: a stored revision, or a change of the same batch by its index. */
export interface RoleDraft {
  name: string;
  target: string;
  exact?: number | { change: number };
}

/** An excerpt of a message's clean text, in half-open code points. */
export interface SpanDraft {
  pos: number;
  hash: string;
  lo: number;
  hi: number;
  quote: string;
}

/** One revision a batch adds. With `create` its node is new. */
export interface Change {
  nodeId: string;
  create?: { kind: NodeKind; predicate: string };
  audience: Audience;
  title: string;
  body: string;
  value: string | null;
  roles: readonly RoleDraft[];
  cues: readonly { kind: CueKind; term: string }[];
  span: SpanDraft;
}

export interface Batch {
  /** The last message position the batch covers. */
  through: number;
  /** The hash of everything learned so far with this batch's messages. */
  inputHash: string;
  changes: readonly Change[];
  /** Whether the player asked for it with 지금 배우기. */
  manual?: boolean;
  /** The model's summary of what it learned, or '' for none. */
  summary?: string;
}

export interface StoredRole {
  name: string;
  target: string;
  exactRev: number | null;
}

/** What goes with revisions, by revision ID. */
export interface Attached {
  roles: ReadonlyMap<number, readonly StoredRole[]>;
  cues: ReadonlyMap<number, readonly string[]>;
}

/**
 * A player's change to one node, made from one of its revisions. Its origin, message position, and
 * excerpts carry over, and so does whatever `put` leaves out. With `put` null the node is gone.
 */
export interface Amendment {
  from: number;
  put: {
    title?: string;
    body?: string;
    value?: string | null;
    audience?: Audience;
    roles?: readonly StoredRole[];
    cues?: readonly { kind: CueKind; term: string }[];
  } | null;
}

/** What a revision cites and is found by, to show the player. */
export interface Cited {
  quotes: { pos: number; quote: string }[];
  cues: { kind: CueKind; term: string }[];
}

/** What the player did: changed entries, deleted one, or took a delete back with 되돌리기. */
export type PlayerCause = Extract<CheckpointCause, 'edit' | 'delete' | 'restore'>;

export interface Facts {
  /** The batches learned along the room's chain, oldest first, also those of a chain the room shares. None for a room without a head. */
  learned(chatId: string): Promise<LearnedBatch[]>;
  /** Records the attempt on a batch: only the newest ticket of a room can commit. */
  begin(chatId: string, target: number, ticket: string, batchKey: string): Promise<void>;
  /**
   * Adds the batch after `from` and moves the room's head to it. Rejects with a stale head
   * (`isStaleHead`), storing nothing, when the head, the room's history, or the ticket is no longer
   * what the attempt started with.
   */
  commit(
    chatId: string,
    from: RoomHead,
    work: { ticket: string; batchKey: string },
    batch: Batch,
  ): Promise<RoomHead>;
  /**
   * Adds the player's changes after `from` as one checkpoint of the room's chain and moves the
   * room's head to it, so a rewind to an earlier checkpoint takes them back. Rejects with a stale
   * head, storing nothing, when the room moved on.
   */
  amend(
    chatId: string,
    from: RoomHead,
    changes: readonly Amendment[],
    cause: PlayerCause,
  ): Promise<RoomHead>;
  /**
   * Takes out of the room what only messages the chat no longer holds supported, as one checkpoint
   * after `from` that covers the chat as it reads now. `present` holds the hashes of the messages
   * it covers. A node whose newest revision cites none of them goes back to its newest revision that
   * cites one, or goes, unless something that stays links to it. Rejects with a stale head when the
   * room moved on.
   */
  forget(
    chatId: string,
    from: RoomHead,
    present: readonly string[],
    covers: { through: number; inputHash: string },
  ): Promise<RoomHead>;
  /** The roles and cues of the revisions. */
  attached(revisions: readonly number[]): Promise<Attached>;
  /** The excerpts and cues of the revisions, by revision ID. */
  cited(revisions: readonly number[]): Promise<Map<number, Cited>>;
}

const text = (value: PalaceSqlValue | undefined): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

const LEARNED = `WITH RECURSIVE
history(cp, distance) AS (
  SELECT head, 0 FROM room WHERE chat_id = ?
  UNION ALL
  SELECT c.parent_id, h.distance + 1 FROM history h JOIN checkpoint c ON c.id = h.cp WHERE c.parent_id IS NOT NULL
)
SELECT c.id, c.through_pos, c.input_hash, c.cause FROM history h JOIN checkpoint c ON c.id = h.cp WHERE c.input_hash != '' ORDER BY h.distance DESC`;

/** Every revision along the room's chain, oldest first, with the hashes of the messages it cites. */
const CHAIN_REVISIONS = `WITH RECURSIVE
history(cp, distance) AS (
  SELECT head, 0 FROM room WHERE chat_id = ?
  UNION ALL
  SELECT c.parent_id, h.distance + 1 FROM history h JOIN checkpoint c ON c.id = h.cp WHERE c.parent_id IS NOT NULL
)
SELECT r.id, r.node_id, r.op, (SELECT group_concat(s.message_hash, ' ') FROM evidence e JOIN span s ON s.id = e.span_id WHERE e.rev = r.id) AS cites
FROM history h JOIN revision r ON r.checkpoint_id = h.cp ORDER BY h.distance DESC, r.seq`;

export function createFacts(db: PalaceDatabase, orm: Orm): Facts {
  /**
   * Adds the changes after `from` as one checkpoint of the room's chain and moves the room's head to
   * it. Each change is made from one of the node's revisions, whose origin, message position, and
   * excerpts carry over.
   */
  function amendAt(
    chatId: string,
    from: RoomHead,
    changes: readonly Amendment[],
    written: { cause: CheckpointCause; throughPos: number; inputHash: string },
  ): Promise<RoomHead> {
    return orm.transaction(async (tx) => {
      const [added] = await tx
        .insert(checkpoint)
        .values({ parentId: from.head, collectionId: null, createdAt: Date.now(), ...written })
        .returning({ id: checkpoint.id });
      for (const [seq, change] of changes.entries()) {
        const found = await tx.select().from(revision).where(eq(revision.id, change.from));
        if (!found.length || found[0].op !== 'put')
          throw staleHead(`Revision ${change.from} is no longer there to change`);
        const base = found[0];
        const kept = {
          checkpointId: added.id,
          seq,
          pos: base.pos,
          nodeId: base.nodeId,
          origin: base.origin,
        };
        const { put } = change;
        if (!put) {
          await tx.insert(revision).values({ ...kept, op: 'remove', audience: base.audience });
          continue;
        }
        const [stored] = await tx
          .insert(revision)
          .values({
            ...kept,
            op: 'put',
            audience: put.audience ?? base.audience,
            title: put.title ?? base.title,
            body: put.body ?? base.body,
            value: put.value === undefined ? base.value : put.value,
          })
          .returning({ id: revision.id });
        const roles = put.roles ?? (await tx.select().from(role).where(eq(role.rev, base.id)));
        if (roles.length)
          await tx.insert(role).values(
            roles.map(({ name, target, exactRev }) => ({
              rev: stored.id,
              name,
              target,
              exactRev,
            })),
          );
        const cites = await tx.select().from(evidence).where(eq(evidence.rev, base.id));
        if (cites.length)
          await tx.insert(evidence).values(cites.map(({ spanId }) => ({ rev: stored.id, spanId })));
        const cues = put.cues ?? (await tx.select().from(cue).where(eq(cue.rev, base.id)));
        if (cues.length)
          await tx
            .insert(cue)
            .values(cues.map(({ kind, term }) => ({ rev: stored.id, kind, term })))
            .onConflictDoNothing();
      }
      const moved = await tx
        .update(room)
        .set({ head: added.id })
        .where(
          and(
            eq(room.chatId, chatId),
            eq(room.head, from.head),
            eq(room.historyRev, from.historyRev),
          ),
        )
        .returning({ head: room.head });
      if (!moved.length)
        throw staleHead(`Room ${chatId} has moved on from checkpoint ${from.head}`);
      return { ...from, head: added.id };
    });
  }

  return {
    async learned(chatId) {
      const rows = await db.query(LEARNED, [chatId]);
      return rows.map((row) => ({
        checkpoint: Number(row.id),
        through: Number(row.through_pos),
        hash: text(row.input_hash),
        ...(row.cause === 'forget' ? { restart: true } : {}),
      }));
    },

    async begin(chatId, target, ticket, batchKey) {
      await orm
        .insert(extractionWork)
        .values({ chatId, target, ticket, batchKey })
        .onConflictDoUpdate({ target: extractionWork.chatId, set: { target, ticket, batchKey } });
    },

    commit(chatId, from, work, batch) {
      return orm.transaction(async (tx) => {
        const [added] = await tx
          .insert(checkpoint)
          .values({
            parentId: from.head,
            collectionId: null,
            throughPos: batch.through,
            inputHash: batch.inputHash,
            createdAt: Date.now(),
            cause: batch.manual ? 'learn_now' : 'learn',
            summary: batch.summary || null,
          })
          .returning({ id: checkpoint.id });
        const revisions: number[] = [];
        const spans = new Map<string, number>();
        for (const [seq, change] of batch.changes.entries()) {
          if (change.create) await tx.insert(node).values({ id: change.nodeId, ...change.create });
          const [stored] = await tx
            .insert(revision)
            .values({
              checkpointId: added.id,
              seq,
              pos: change.span.pos,
              nodeId: change.nodeId,
              op: 'put',
              origin: 'scene',
              audience: change.audience,
              title: change.title,
              body: change.body,
              value: change.value,
            })
            .returning({ id: revision.id });
          revisions.push(stored.id);
          if (change.roles.length) {
            await tx.insert(role).values(
              change.roles.map(({ name, target, exact }) => ({
                rev: stored.id,
                name,
                target,
                exactRev:
                  exact === undefined
                    ? null
                    : typeof exact === 'number'
                      ? exact
                      : revisions[exact.change],
              })),
            );
          }
          const { pos, hash, lo, hi, quote } = change.span;
          const place = `${pos}:${lo}:${hi}`;
          let spanId = spans.get(place);
          if (spanId === undefined) {
            const [cited] = await tx
              .insert(span)
              .values({ checkpointId: added.id, pos, messageHash: hash, lo, hi, quote })
              .returning({ id: span.id });
            spanId = cited.id;
            spans.set(place, spanId);
          }
          await tx.insert(evidence).values({ rev: stored.id, spanId });
          if (change.cues.length)
            await tx
              .insert(cue)
              .values(change.cues.map((each) => ({ rev: stored.id, ...each })))
              .onConflictDoNothing();
        }
        const released = await tx
          .update(extractionWork)
          .set({ ticket: null, batchKey: null })
          .where(
            and(
              eq(extractionWork.chatId, chatId),
              eq(extractionWork.ticket, work.ticket),
              eq(extractionWork.batchKey, work.batchKey),
            ),
          )
          .returning({ chatId: extractionWork.chatId });
        if (!released.length)
          throw staleHead(`Room ${chatId} has a newer attempt than ${work.ticket}`);
        const moved = await tx
          .update(room)
          .set({ head: added.id })
          .where(
            and(
              eq(room.chatId, chatId),
              eq(room.head, from.head),
              eq(room.historyRev, from.historyRev),
            ),
          )
          .returning({ head: room.head });
        if (!moved.length)
          throw staleHead(`Room ${chatId} has moved on from checkpoint ${from.head}`);
        return { ...from, head: added.id };
      });
    },

    amend: (chatId, from, changes, cause) =>
      amendAt(chatId, from, changes, { cause, throughPos: 0, inputHash: '' }),

    async forget(chatId, from, present, covers) {
      const hashes = new Set(present);
      const revisions = new Map<string, { id: number; op: string; gone: boolean }[]>();
      for (const row of await db.query(CHAIN_REVISIONS, [chatId])) {
        const cites = typeof row.cites === 'string' ? row.cites.split(' ') : [];
        const nodeId = text(row.node_id);
        revisions.set(
          nodeId,
          (revisions.get(nodeId) || []).concat({
            id: Number(row.id),
            op: text(row.op),
            gone: cites.length > 0 && !cites.some((hash) => hashes.has(hash)),
          }),
        );
      }
      const changes = new Map<string, Amendment>();
      const current = new Map<string, number>();
      for (const [nodeId, list] of revisions) {
        const newest = list[list.length - 1];
        if (newest.op !== 'put') continue;
        current.set(nodeId, newest.id);
        if (!newest.gone) continue;
        const kept = list.filter((each) => !each.gone).pop();
        if (kept?.op === 'put') current.set(nodeId, kept.id);
        else current.delete(nodeId);
        changes.set(
          nodeId,
          kept?.op === 'put' ? { from: kept.id, put: {} } : { from: newest.id, put: null },
        );
      }
      for (let linked = true; linked;) {
        const roles = current.size
          ? await orm
              .select({ target: role.target })
              .from(role)
              .where(inArray(role.rev, [...current.values()]))
          : [];
        const targets = new Set(roles.map((each) => each.target));
        const keep = [...changes].filter(
          ([nodeId, change]) => change.put === null && targets.has(nodeId),
        );
        keep.forEach(
          ([nodeId, change]) => (changes.delete(nodeId), current.set(nodeId, change.from)),
        );
        linked = keep.length > 0;
      }
      return amendAt(chatId, from, [...changes.values()], {
        cause: 'forget',
        throughPos: covers.through,
        inputHash: covers.inputHash,
      });
    },

    async attached(revisions) {
      const roles = new Map<number, StoredRole[]>();
      const cues = new Map<number, string[]>();
      if (!revisions.length) return { roles, cues };
      const ids = [...revisions];
      for (const row of await orm.select().from(role).where(inArray(role.rev, ids))) {
        roles.set(
          row.rev,
          (roles.get(row.rev) || []).concat({
            name: row.name,
            target: row.target,
            exactRev: row.exactRev,
          }),
        );
      }
      for (const row of await orm.select().from(cue).where(inArray(cue.rev, ids)))
        cues.set(row.rev, (cues.get(row.rev) || []).concat(row.term));
      return { roles, cues };
    },
    async cited(revisions) {
      const cited = new Map<number, Cited>();
      if (!revisions.length) return cited;
      const ids = [...revisions];
      const of = (rev: number): Cited => {
        const held = cited.get(rev) || { quotes: [], cues: [] };
        cited.set(rev, held);
        return held;
      };
      const quotes = await orm
        .select({ rev: evidence.rev, pos: span.pos, quote: span.quote })
        .from(evidence)
        .innerJoin(span, eq(span.id, evidence.spanId))
        .where(inArray(evidence.rev, ids));
      for (const row of quotes) of(row.rev).quotes.push({ pos: row.pos, quote: row.quote });
      for (const row of await orm.select().from(cue).where(inArray(cue.rev, ids)))
        of(row.rev).cues.push({ kind: row.kind, term: row.term });
      return cited;
    },
  };
}
