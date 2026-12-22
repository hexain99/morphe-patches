// The wiki of the story a chat plays, read whole with Crack's own API client: the main page, and
// every page reached from it by links, since nothing lists a wiki's pages (lib/story-wiki.ts).
// What the author hid as a spoiler is left out before anything else reads the pages: Crack keeps
// it from the story's AI, so a rule must not tell it.
import { nativeCrackRequest, statusOf } from '../../../lib/crack-chat.ts';
import type { CrackRequest } from '../../../lib/crack-chat.ts';
import { dataOf, readWikiPage, wikiLinks, wikiPageOf } from '../../../lib/story-wiki.ts';
import type { WikiPage } from '../../../lib/story-wiki.ts';
import { isRecord } from '../../../lib/util.ts';

export interface StoryWiki {
  /** The main page, then the others in the order they were first linked to, without spoilers. */
  pages: Array<Pick<WikiPage, 'id' | 'title' | 'content'>>;
  /** How many linked pages could not be read. */
  unread: number;
}

export interface WikiReader {
  /**
   * The wiki of the chat's story, or null when it has none. Calls `progress` with how many pages it
   * has read, and reads no further once `stopped` answers true. Rejects when the chat or the main
   * page cannot be read.
   */
  read(
    chatId: string,
    progress: (pages: number) => void,
    stopped: () => boolean,
  ): Promise<StoryWiki | null>;
}

/** How many pages are read at once. */
const READS = 4;

/** The markdown without what is between <SPOILER> and </SPOILER>. A spoiler never closed reaches the end. */
export function withoutSpoilers(markdown: string): string {
  let depth = 0;
  return markdown
    .split(/(<\/?SPOILER>)/i)
    .filter((part) => {
      if (/^<SPOILER>$/i.test(part)) {
        depth++;
      } else if (/^<\/SPOILER>$/i.test(part)) {
        depth = Math.max(0, depth - 1);
      } else {
        return depth === 0;
      }
      return false;
    })
    .join('');
}

function createWikiReader(request: CrackRequest): WikiReader {
  const get = (path: string) => request('Crack', 'get', path);
  return {
    async read(chatId, progress, stopped) {
      const story = dataOf(await request('CrackGen', 'get', `/v3/chats/${chatId}`))?.story;
      if (!isRecord(story) || typeof story._id !== 'string') {
        throw new Error('이 채팅의 스토리를 찾지 못했습니다.');
      }
      const main = wikiPageOf(
        await get(`/stories/${story._id}/wiki`).catch((error: unknown) => {
          if (statusOf(error) === 404) {
            return null;
          }
          throw error;
        }),
      );
      if (!main) {
        return null;
      }
      const wiki: StoryWiki = { pages: [], unread: 0 };
      const seen = new Set([main.id]);
      const waiting: Array<string> = [];
      const take = ({ id, title, content, spoiler }: WikiPage) => {
        if (spoiler) {
          return;
        }
        const shown = withoutSpoilers(content);
        wiki.pages.push({ id, title, content: shown });
        for (const link of wikiLinks(shown)) {
          if (!seen.has(link)) {
            waiting.push(link);
          }
          seen.add(link);
        }
      };
      take(main);
      while (waiting.length && !stopped()) {
        progress(wiki.pages.length);
        const read = await Promise.all(
          waiting.splice(0, READS).map((id) => readWikiPage(get, id).catch(() => null)),
        );
        for (const page of read) {
          if (page) {
            take(page);
          } else {
            wiki.unread++;
          }
        }
      }
      return wiki;
    },
  };
}

export const crackWiki = (): WikiReader => createWikiReader(nativeCrackRequest());
