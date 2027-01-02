// What the player's note on the story's time says about dates, worked out for the summary model as the
// userscript does. The note itself always goes to the model as it is written.
import type { LogLine } from './turns.ts';

const DAY_MS = 86_400_000;
/** A leap year, so that February 29 counts as a date in a note without a year. */
const ANY_YEAR = 2000;
const COMMON_YEAR = 2001;

export type StoryCalendar =
  | { year: number }
  | {
      anchorDay: number;
      /** The date of each numbered day the turns name, as "0925.06.13", or "6월 13일" without a year. */
      dayDates: Record<string, string>;
    };

/**
 * The year of a note such as "925년", or the dates that one such as "1일차=6월 12일" gives the numbered
 * days in `logs`. Null for any other note.
 */
export function storyCalendar(
  storyTime: string,
  logs: ReadonlyArray<LogLine>,
): StoryCalendar | null {
  const note = storyTime.trim().normalize('NFKC');
  const only = Number(/^(?:연도\s*[:=]?\s*)?(\d{1,4})\s*년?$/.exec(note)?.[1]);
  if (only) {
    return { year: only };
  }
  const anchor = /(?:^|[^\d])(\d{1,7})\s*일\s*차/.exec(note);
  const date =
    /(?:^|[^\d])(?:(\d{1,4})\s*[년./-]\s*)?(\d{1,2})\s*[월./-]\s*(\d{1,2})(?!\d)\s*일?/.exec(
      note.replace(/\d{1,7}\s*일\s*차/, ' '),
    );
  if (!anchor || !date) {
    return null;
  }
  const anchorDay = Number(anchor[1]);
  const year = date[1] ? Number(date[1]) : ANY_YEAR;
  const month = Number(date[2]) - 1;
  const day = Number(date[3]);
  const base = new Date(0);
  base.setUTCFullYear(year, month, day);
  if (!year || base.getUTCMonth() !== month || base.getUTCDate() !== day) {
    return null;
  }
  const dayDates: Record<string, string> = {};
  for (const { text } of logs) {
    for (const match of text.matchAll(/(?:^|[^\d])(\d{1,7})\s*일\s*차/g)) {
      const named = Number(match[1]);
      const after = named - anchorDay;
      const at = new Date(base.getTime() + after * DAY_MS);
      const [y, m, d] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()];
      if (!(y > 0 && y <= 9999)) {
        continue;
      }
      if (date[1]) {
        const two = (part: number) => String(part).padStart(2, '0');
        dayDates[named] = `${String(y).padStart(4, '0')}.${two(m + 1)}.${two(d)}`;
        continue;
      }
      // Without a year, a day whose date depends on whether February has 29 days gets none.
      const common = new Date(Date.UTC(COMMON_YEAR, month, day + after));
      if (common.getUTCMonth() === m && common.getUTCDate() === d) {
        dayDates[named] = `${m + 1}월 ${d}일`;
      }
    }
  }
  return { anchorDay, dayDates };
}
