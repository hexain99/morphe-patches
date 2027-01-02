// What the player keeps about their chat profiles besides what Crack does: tags, a memo, and the
// stories a profile is linked to, by the profile's ID on Crack's server. It stays on the device.
import type { Documents } from '../../lib/documents.ts';
import { createSettingsStore } from '../../lib/settings.ts';
import { isRecord, text } from '../../lib/util.ts';

export interface StoryLink {
  id: string;
  name: string;
  /** The address of the story's cover, or '' without one. */
  image: string;
}

export interface Details {
  tags: ReadonlyArray<string>;
  memo: string;
  stories: ReadonlyArray<StoryLink>;
}

type DetailsByProfile = Readonly<Record<string, Details>>;

/** The details of one profile, stored or still in its form. */
export interface ProfileDetails {
  get: () => Details;
  change: (update: (current: Details) => Details) => void;
  subscribe: (listener: () => void) => () => void;
}

/** What the player wrote in a profile's form and has not submitted. */
export interface Draft extends ProfileDetails {
  /** What is in the box for a new tag, which Crack's button submits without the keyboard's "완료". */
  typedTag: () => string;
  typeTag: (typed: string) => void;
  /** What submitting stores: the details with the typed tag. */
  submitted: () => Details;
  /** Whether that differs from what is stored. */
  isChanged: () => boolean;
}

export const NO_DETAILS: Details = { tags: [], memo: '', stories: [] };
export const TAG_MAX = 20;
export const MEMO_MAX = 500;

const FILE_FORMAT = 'crack-profile-details';

const hasDetails = ({ tags, memo, stories }: Details): boolean =>
  tags.length > 0 || memo !== '' || stories.length > 0;

/** A tag as it is stored, or '' for a text that holds none. */
const tagOf = (typed: string): string =>
  typed
    .trim()
    .replace(/^#+\s*/, '')
    .slice(0, TAG_MAX)
    .trim();

export function withTag(details: Details, typed: string): Details {
  const tag = tagOf(typed);
  return tag && !details.tags.includes(tag)
    ? { ...details, tags: [...details.tags, tag] }
    : details;
}

export const withoutTag = (details: Details, tag: string): Details => ({
  ...details,
  tags: details.tags.filter((each) => each !== tag),
});

export const withoutStory = (details: Details, storyId: string): Details => ({
  ...details,
  stories: details.stories.filter(({ id }) => id !== storyId),
});

export const withStory = (details: Details, story: StoryLink): Details => ({
  ...details,
  stories: [...withoutStory(details, story.id).stories, story],
});

export const isLinked = (details: Details, storyId: string): boolean =>
  details.stories.some(({ id }) => id === storyId);

/** Details from JSON, leaving out what is not of their shape. */
function parseDetails(stored: unknown): Details {
  const { tags, memo, stories } = isRecord(stored) ? stored : {};
  const tagged = (Array.isArray(tags) ? tags : []).map(text).reduce(withTag, NO_DETAILS);
  return (Array.isArray(stories) ? stories : [])
    .filter(isRecord)
    .map(({ id, name, image }) => ({ id: text(id), name: text(name), image: text(image) }))
    .filter(({ id }) => id)
    .reduce(withStory, { ...tagged, memo: text(memo).slice(0, MEMO_MAX) });
}

const parseAll = (stored: unknown): DetailsByProfile =>
  Object.fromEntries(
    Object.entries(isRecord(stored) ? stored : {}).map(([id, details]) => [
      id,
      parseDetails(details),
    ]),
  );

/** The details in an exported file, by profile ID. Throws for a file of anything else. */
export function readFile(body: string): DetailsByProfile {
  let file: unknown;
  try {
    file = JSON.parse(body);
  } catch {
    file = null;
  }
  if (!isRecord(file) || file.format !== FILE_FORMAT || !isRecord(file.profiles)) {
    throw new Error('프로필 태그·메모 파일이 아니에요');
  }
  return parseAll(file.profiles);
}

/** How many of the profiles have each tag, the most used first. */
export function countTags(
  all: ReadonlyArray<Details>,
): ReadonlyArray<readonly [tag: string, count: number]> {
  const counts = new Map<string, number>();
  all.forEach(({ tags }) => tags.forEach((tag) => counts.set(tag, (counts.get(tag) ?? 0) + 1)));
  return [...counts].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1));
}

export type DetailsStore = ReturnType<typeof createDetailsStore>;

export function createDetailsStore(documents: Documents, report: (message: string) => void) {
  const stored = createSettingsStore({ documents, name: 'profiles', parse: parseAll, report });

  /** Stores the details of the profiles in `changed`. A profile left without any loses its entry. */
  const set = (changed: DetailsByProfile) =>
    stored.change((all) =>
      Object.fromEntries(
        Object.entries({ ...all, ...changed }).filter(([, details]) => hasDetails(details)),
      ),
    );

  /** For api.backup: every profile's details. An import puts each in place of the same profile's and keeps the others. */
  const backup: PalaceBackup = {
    version: 1,
    export: stored.backup.export,
    async import(data, from) {
      // Read before the merge, so what could not be read is not taken for nothing stored.
      await stored.backup.export({ secrets: false });
      await stored.backup.import({ ...stored.get(), ...parseAll(data) }, from);
    },
  };

  /** A draft that starts from what is stored for the profile, or from nothing for one Crack has yet to create. */
  function draft(id?: string): Draft {
    const listeners = new Set<() => void>();
    let written: Details | undefined;
    const saved = () => (id === undefined ? undefined : stored.get()[id]) ?? NO_DETAILS;
    let typedTag = '';
    const get = () => written ?? saved();
    const submitted = () => withTag(get(), typedTag);
    const notify = () => listeners.forEach((listener) => listener());
    return {
      get,
      typedTag: () => typedTag,
      typeTag(typed) {
        typedTag = typed;
        notify();
      },
      submitted,
      isChanged: () => JSON.stringify(submitted()) !== JSON.stringify(saved()),
      change(update) {
        written = update(get());
        notify();
      },
      subscribe(listener) {
        listeners.add(listener);
        const unsubscribe = stored.subscribe(listener);
        return () => {
          listeners.delete(listener);
          unsubscribe();
        };
      },
    };
  }

  return {
    backup,
    draft,
    all: stored.get,
    subscribe: stored.subscribe,
    set,
    of: (id: string): ProfileDetails => ({
      get: () => stored.get()[id] ?? NO_DETAILS,
      change: (update) =>
        stored.change((all) => {
          const details = update(all[id] ?? NO_DETAILS);
          const { [id]: _, ...others } = all;
          return hasDetails(details) ? { ...others, [id]: details } : others;
        }),
      subscribe: stored.subscribe,
    }),
    remove: (id: string) => set({ [id]: NO_DETAILS }),
    /** Everything stored, as the text of a file. Rejects while it cannot be read. */
    async exportFile(): Promise<string> {
      await stored.settled();
      if (!stored.isLoaded()) {
        throw new Error('저장된 정보를 읽지 못했어요');
      }
      return JSON.stringify({ format: FILE_FORMAT, version: 1, profiles: stored.get() }, null, 2);
    },
  };
}
