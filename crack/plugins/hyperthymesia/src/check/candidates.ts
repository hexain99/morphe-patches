// Which of a finished reply's sentences are worth asking a decision model about, and against which
// of the room's entries. It runs on the room's prepared view, in memory, and decides nothing: sharing
// words with an entry says a sentence speaks of the same thing, never that it contradicts it.
//
// A sentence is paired with an entry that holds two of its words, as automatic recall asks of a
// draft, and with what holds now, a state or an open promise, one link away from such an entry. Only
// what can still be contradicted is an entry to check against: a rule, a state, an open promise, or
// what an entity is. A scene happened and a report was said, whatever the story does next. An entry
// later turns can change is left out while a message not learned from yet speaks of it, since the
// reply may be right about what changed. A reply that holds an entry's statement as it stands agrees
// with it.
//
// Words miss a sentence that says the same thing otherwise. A few of the sentences no entry's words
// answered are compared by semantic search with the room's encoder on the device (embed/semantic.ts), when
// the room has one, and each brings the entry nearest to it. Being semantically near decides as little
// as sharing words does.
import { fold } from '../store/search.ts';
import type { Entry, RoomView } from '../store/view.ts';
import { statement } from '../compose/recall.ts';

/** A sentence of a reply with an entry it may contradict. */
export interface Pair {
  /** The sentence, as the reply has it. */
  passage: string;
  /** The sentence with the ones around it, to tell who speaks and when. */
  around: string;
  entry: Entry;
}

/** How many of a sentence's words an entry must hold. */
const WORDS_NEEDED = 2;
/** The most pairs one reply is checked for. */
export const PAIRS = 3;
/** How many sentences before a sentence go with it, and how many after. */
const BEFORE = 2;
const AFTER = 1;
/** The most sentences one reply has compared by semantic search. */
export const MEANT = 2;

const SENTENCES = /[^.!?。…\n]+[.!?。…]*["'”’」』)\]*]*/g;

/** The reply's sentences, in order, without the white space around them. */
export function sentences(reply: string): string[] {
  return (reply.match(SENTENCES) || []).map((sentence) => sentence.trim()).filter(Boolean);
}

/** What holds whatever happens next comes first: a rule, then a state, a promise, and what an entity is. */
const RANK: Partial<Record<string, number>> = { rule: 0, state: 1, promise: 2, entity: 3 };

/**
 * The reply's sentences to compare by semantic search, by their place in `sentences(reply)`: those no entry
 * holds two words of, the longest first, at most `MEANT`.
 */
export function unmatched(view: RoomView, reply: string): number[] {
  return sentences(reply)
    .map((sentence, index) => ({
      index,
      length: sentence.length,
      matched: view.matches(sentence).some((match) => match.terms.length >= WORDS_NEEDED),
    }))
    .filter((each) => !each.matched)
    .sort((a, b) => b.length - a.length)
    .slice(0, MEANT)
    .map((each) => each.index);
}

/**
 * The pairs to ask about, best first, at most `PAIRS`: each entry once, with the sentence that
 * shares most with it. `tail` are the texts of the chat's messages nothing was learned from yet,
 * the reply itself left out. `near` are the entries semantically close to some of the sentences,
 * nearest first, by the sentence's place in `sentences(reply)`; only the nearest of each is taken.
 */
export function candidates(
  view: RoomView,
  reply: string,
  tail: readonly string[],
  near: ReadonlyMap<number, readonly { revision: number }[]> = new Map(),
): Pair[] {
  const said = fold(reply);
  const unsure = new Set(
    tail.flatMap((text) =>
      view
        .matches(text)
        .flatMap((match) =>
          match.entry.mutable && match.terms.length >= WORDS_NEEDED ? [match.entry.revision] : [],
        ),
    ),
  );
  const checkable = (entry: Entry) =>
    RANK[entry.kind] !== undefined &&
    !unsure.has(entry.revision) &&
    !said.includes(fold(statement(entry)).replace(/[.!?。…]+$/, ''));
  const all = sentences(reply);
  const best = new Map<Entry, { index: number; score: number }>();
  const offer = (entry: Entry, index: number, score: number) => {
    const held = best.get(entry);
    if (checkable(entry) && (!held || score > held.score)) best.set(entry, { index, score });
  };
  all.forEach((sentence, index) => {
    for (const match of view.matches(sentence)) {
      if (match.terms.length < WORDS_NEEDED) continue;
      offer(match.entry, index, match.score);
      // What is linked ranks under every entry the sentence's own words found.
      for (const linked of view.linked(match.entry)) if (linked.mutable) offer(linked, index, 0);
    }
  });
  // What is semantically near ranks with what is linked.
  near.forEach((found, index) => {
    const nearest =
      found.length && index < all.length
        ? view.entries.find((entry) => entry.revision === found[0].revision)
        : undefined;
    if (nearest) offer(nearest, index, 0);
  });
  return [...best]
    .sort(([a, x], [b, y]) => (RANK[a.kind] ?? 0) - (RANK[b.kind] ?? 0) || y.score - x.score)
    .slice(0, PAIRS)
    .map(([entry, { index }]) => ({
      passage: all[index],
      around: all.slice(Math.max(0, index - BEFORE), index + AFTER + 1).join(' '),
      entry,
    }));
}
