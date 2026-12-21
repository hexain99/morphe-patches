// Automatic recall: which of the room's entries a draft calls for without the player picking them.
// It runs on the room's prepared view and on what was last read of the chat, all in memory.
//
// An entry qualifies when two of the draft's words are words of the entry, so a name alone, or one
// shared everyday word, recalls nothing; such an entry is still found with `@`. Of the entries that
// answer to the same words, only the best one is recalled, and none when two are equally good: the
// player picks between them with `@`. An entry whose statement the chat already holds is left out.
//
// What the draft's words recall brings what the room's graph links to it: the states, promises,
// scenes, and reports one role away, so a draft about the key also gets who holds it and what was
// promised about it, although the key's own entry answered those words. A link is followed one
// step, and never to an entity, whose entry only describes it: who takes part in something does not
// make everything about them relevant.
import { fold, type Match, terms } from '../store/search.ts';
import type { Entry, RoomView } from '../store/view.ts';

/** A message of the chat, as far as recall reads it. */
export interface Turn {
  /** The stored message's ID, when it was read from Crack. */
  id?: string;
  role: string;
  content: string;
}

/** Crack's own memory of the chat, by kind, as texts. */
export interface NativeMemory {
  goal: readonly string[];
  shortTerm: readonly string[];
  longTerm: readonly string[];
  relationship: readonly string[];
}

/** What was last read of the chat. A part that is null was not read, or is out of date. */
export interface ChatContext {
  /** The newest messages, oldest first. */
  recent: readonly Turn[] | null;
  memory: NativeMemory | null;
  /** The texts of the chat's messages that nothing was learned from yet. */
  tail?: readonly string[];
}

/** How many of the draft's words an entry must hold to be recalled without being picked. */
const WORDS_NEEDED = 2;
/** The most reminders one draft gets by links alone. */
const LINKED = 3;
/** The most reminders one draft gets by the words of the reply it answers. */
const REPLIED = 2;

/** The sentence an entry adds to a message: its text on one line. */
export const statement = (entry: Pick<Entry, 'body'>): string =>
  entry.body.replace(/\s*\n\s*/g, ' ').trim();

/** A statement as it is compared with other text: folded, without the punctuation that ends it. */
const claim = (entry: Pick<Entry, 'body'>): string =>
  fold(statement(entry)).replace(/[.!?。…]+$/, '');

/** Whether two entries say the same thing in the same words. */
export const sameClaim = (a: Pick<Entry, 'body'>, b: Pick<Entry, 'body'>): boolean =>
  claim(a) === claim(b);

/**
 * Whether the next reply already has the entry's statement, so repeating it adds nothing: the
 * player wrote it in the draft, the last exchange or the reply recall searched holds it, or one of
 * Crack's memories that go with every reply does. Only the statement itself counts, never a shared
 * name or similar wording. A long-term memory may not reach the reply, so it covers nothing, and neither does anything that
 * was not read.
 */
export function isCovered(
  entry: Pick<Entry, 'body'>,
  draft: string,
  context: ChatContext,
  reply = '',
): boolean {
  const said = claim(entry);
  if (!said) return true;
  const lastUser = context.recent
    ? context.recent.map((turn) => turn.role).lastIndexOf('user')
    : -1;
  const lastExchange = context.recent ? context.recent.slice(Math.max(lastUser, 0)) : [];
  const fresh = context.memory
    ? [...context.memory.shortTerm, ...context.memory.relationship, ...context.memory.goal]
    : [];
  return [draft, reply, ...lastExchange.map((turn) => turn.content), ...fresh].some((text) =>
    fold(text).includes(said),
  );
}

/** The text of the story's newest reply among the messages, or '' when they hold none. */
export const lastReply = (recent: readonly Turn[] | null): string =>
  (recent || []).filter((turn) => turn.role === 'assistant').pop()?.content || '';

const shares = (a: Match, b: Match) => a.terms.some((term) => b.terms.includes(term));

/** An entry a draft is semantically close to: what semantic search gives recall. */
export interface Near {
  revision: number;
}

/**
 * Why an entry was recalled without being picked: the words of the draft it shares, as the player
 * wrote them, the words of the story's last reply it shares, the entry the draft's words recalled
 * that the graph links it to, or how semantically close it is.
 */
export type Why =
  | { by: 'words'; words: readonly string[] }
  | { by: 'reply'; words: readonly string[] }
  | { by: 'link'; from: Entry }
  | { by: 'meaning' };

/** An entry recalled without being picked, with why. */
export interface Recalled {
  entry: Entry;
  why: Why;
}

/** The draft's words that give any of the terms, without the punctuation around them, each once. */
const wordsGiving = (draft: string, shared: readonly string[]): string[] => [
  ...new Set(
    draft
      .split(/\s+/)
      .flatMap((word) =>
        terms(word).some((term) => shared.includes(term))
          ? [word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')]
          : [],
      ),
  ),
];

/** What holds now, a state or a promise, goes before what happened or was said. */
const standing = (entry: Entry): boolean => entry.kind === 'state' || entry.kind === 'promise';

/**
 * The entries linked to the ones the draft speaks of, best first: what holds now, then what
 * happened; of those, the ones that share more with the draft, then the ones written later. Each
 * is from the first of `spoken` that links to it.
 */
function linkedTo(view: RoomView, spoken: readonly Entry[], matches: readonly Match[]): Recalled[] {
  const score = new Map(matches.map((match) => [match.entry, match.score]));
  const from = new Map<Entry, Entry>();
  for (const entry of spoken)
    for (const other of view.linked(entry))
      if (other.kind !== 'entity' && !spoken.includes(other) && !from.has(other))
        from.set(other, entry);
  return view.entries
    .flatMap((entry) => {
      const linker = from.get(entry);
      return linker ? [{ entry, why: { by: 'link', from: linker } as const }] : [];
    })
    .reverse()
    .sort(
      (a, b) =>
        Number(standing(b.entry)) - Number(standing(a.entry)) ||
        (score.get(b.entry) || 0) - (score.get(a.entry) || 0),
    );
}

/**
 * Of the matches that share enough words with a text, the entries the text speaks of: the best of
 * those that answer to the same words, none where two are equally good, and none for the words
 * already `answered`, which it adds the words it answers to.
 */
function spokenOf(
  qualified: readonly Match[],
  answered: Set<string>,
  unsure: ReadonlySet<number>,
): Entry[] {
  return qualified.flatMap((match) => {
    if (match.terms.some((term) => answered.has(term))) return [];
    match.terms.forEach((term) => answered.add(term));
    const tied = qualified.some(
      (other) => other !== match && other.score === match.score && shares(other, match),
    );
    return tied || unsure.has(match.entry.revision) ? [] : [match.entry];
  });
}

/**
 * The entries the draft recalls, best first: the ones its words recall, then at most `LINKED` of
 * the ones linked to what its words speak of. `skip` says which entries are out: those the player
 * picked or removed. Such an entry, or one already said, still brings what is linked to it, since
 * the draft speaks of it all the same; an entry that waits for unlearned turns does not, since its
 * links may have changed with it.
 *
 * `near` are the entries semantically close to the draft, nearest first, each close enough to be
 * recalled without sharing a word with it. Only the nearest is taken, as only the best of the
 * entries that answer to the same words is, and it passes the same checks. Both searches count by
 * rank alone, never by comparing their scores: an entry found both ways is first, and otherwise the
 * nearest entry stands next to the best match by words, before what is linked.
 *
 * `reply` is the story's last reply, in a room that also recalls by it, so a draft that only answers
 * it ("of course") gets what the reply asked about. Its words recall as the draft's do, except for
 * words the draft's own reminders answer to, and at most `REPLIED` such entries go after everything
 * the draft recalls. They bring nothing linked, which only the draft's own words do.
 *
 * `semantic` is given in a room that finds by semantic search alone: no entry is recalled by the
 * words of the draft or the reply. The nearest entry stands first and brings what the graph links to
 * it, as the entries the draft's words speak of do otherwise, and the reply recalls the first entry of
 * `semantic.reply`, the entries close to it, that passes and is not recalled already.
 */
export function recall(
  view: RoomView,
  draft: string,
  context: ChatContext,
  skip: (entry: Entry) => boolean,
  near: readonly Near[] = [],
  reply = '',
  semantic?: { reply: readonly Near[] },
): Recalled[] {
  const matches = semantic ? [] : view.matches(draft);
  const qualified = matches.filter((match) => match.terms.length >= WORDS_NEEDED);
  // What a message not learned from yet speaks of may have changed with it, so an entry that later turns can change waits.
  const unsure = new Set(
    (context.tail || []).flatMap((text) =>
      view
        .matches(text)
        .flatMap((match) =>
          match.entry.mutable && match.terms.length >= WORDS_NEEDED ? [match.entry.revision] : [],
        ),
    ),
  );
  const passes = (entry: Entry) =>
    !unsure.has(entry.revision) && !skip(entry) && !isCovered(entry, draft, context, reply);
  const answered = new Set<string>();
  const spoken = spokenOf(qualified, answered, unsure);
  // An entity and what is linked to it do not compete: the draft speaks of the entity also when one of those answered its words.
  const behind = qualified.flatMap((match) =>
    match.entry.kind === 'entity' &&
    !spoken.includes(match.entry) &&
    spoken.some((entry) => view.linked(entry).includes(match.entry))
      ? [match.entry]
      : [],
  );
  const byWords = qualified.flatMap((match): Recalled[] =>
    spoken.includes(match.entry) && passes(match.entry)
      ? [{ entry: match.entry, why: { by: 'words', words: wordsGiving(draft, match.terms) } }]
      : [],
  );
  const nearest = near.length
    ? view.entries.find((entry) => entry.revision === near[0].revision)
    : undefined;
  const fromNearest = semantic && nearest && !unsure.has(nearest.revision) ? [nearest] : [];
  const linked = linkedTo(view, spoken.concat(behind, fromNearest), matches).filter((found) =>
    passes(found.entry),
  );
  const own = ((): Recalled[] => {
    if (!nearest || !passes(nearest)) return byWords.concat(linked.slice(0, LINKED));
    const both = byWords.find((found) => found.entry === nearest);
    const others = byWords.filter(
      (found) => found.entry !== nearest && !sameClaim(found.entry, nearest),
    );
    const semantic: Recalled = both || { entry: nearest, why: { by: 'meaning' } };
    const result = both
      ? [semantic, ...others]
      : [...others.slice(0, 1), semantic, ...others.slice(1)];
    return result.concat(
      linked
        .filter(
          (found) =>
            !result.some((each) => each.entry === found.entry) && !sameClaim(found.entry, nearest),
        )
        .slice(0, LINKED),
    );
  })();
  if (!reply.trim()) return own;
  if (semantic) {
    const close = semantic.reply.flatMap(
      (found) => view.entries.find((entry) => entry.revision === found.revision) || [],
    );
    const first = close.find(
      (entry) =>
        passes(entry) &&
        !own.some((found) => found.entry === entry || sameClaim(found.entry, entry)),
    );
    return first ? own.concat({ entry: first, why: { by: 'reply', words: [] } }) : own;
  }
  const heard = view.matches(reply).filter((match) => match.terms.length >= WORDS_NEEDED);
  const replied = spokenOf(heard, answered, unsure);
  const byReply = heard.flatMap((match): Recalled[] =>
    replied.includes(match.entry) &&
    passes(match.entry) &&
    !own.some((found) => found.entry === match.entry || sameClaim(found.entry, match.entry))
      ? [{ entry: match.entry, why: { by: 'reply', words: wordsGiving(reply, match.terms) } }]
      : [],
  );
  return own.concat(byReply.slice(0, REPLIED));
}
