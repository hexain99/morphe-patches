// Corrections of a reply as replacements of single passages, so that everything outside them stays as
// the story wrote it. Every passage is looked up in the reply as it was checked, never in a text
// another replacement already changed, so two that swap names do not undo each other.

/** One passage of a reply, what takes its place, and the memory that asks for it. */
export interface Change {
  from: string;
  to: string;
  title: string;
  statement: string;
}

export type Placed<C extends Pick<Change, 'from' | 'to'> = Change> = C & { at: number };

const FENCE = /`{3,}|~{3,}/g;
const fences = (text: string): string => (text.match(FENCE) ?? []).join(' ');

/** The reply with the placed changes, which are in the order of their places. */
export function replaced(
  reply: string,
  placed: ReadonlyArray<Placed<Pick<Change, 'from' | 'to'>>>,
): string {
  let text = '';
  let end = 0;
  for (const { at, from, to } of placed) {
    text += reply.slice(end, at) + to;
    end = at + from.length;
  }
  return text + reply.slice(end);
}

/**
 * The changes with their places, in order, or undefined when one cannot be used: its passage is not in
 * the reply exactly once, overlaps another, or holds a code block's fence, or it changes nothing, adds or
 * breaks a fence, or together they leave no text.
 */
export function place<C extends Pick<Change, 'from' | 'to'>>(
  reply: string,
  changes: ReadonlyArray<C>,
): Array<Placed<C>> | undefined {
  const placed = changes
    .map((change) => ({ ...change, at: reply.indexOf(change.from) }))
    .sort((a, b) => a.at - b.at);
  const sound = placed.every((change, index) => {
    const { from, to, at } = change;
    const before = index ? placed[index - 1] : undefined;
    return (
      from !== '' &&
      from !== to &&
      at >= 0 &&
      reply.indexOf(from, at + 1) < 0 &&
      (!before || before.at + before.from.length <= at) &&
      !fences(from) &&
      fences(replaced(reply, [change])) === fences(reply)
    );
  });
  return sound && replaced(reply, placed).trim() ? placed : undefined;
}
