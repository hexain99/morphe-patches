// The pages of a story's wiki (오리지널 위키), read with Crack's own API client:
//   - GET /stories/<storyId>/wiki answers the wiki's main page, and 404 for a story without a wiki.
//   - GET /wiki/documents/<documentId> answers any page in the same form: `document`, with
//     documentId, title, isSpoilerPage, and its markdown in `content`.
// Nothing lists a wiki's pages. They link to each other in their markdown as
// [name](/__wiki/<documentId>).
import { isRecord } from './util.ts';

export interface WikiPage {
  id: string;
  title: string;
  /** Markdown, with what the author hid from readers still between <SPOILER> and </SPOILER>. */
  content: string;
  /** Whether the author hid the whole page as a spoiler. */
  spoiler: boolean;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** A response's body, which Crack wraps as {result, data} unless its client already unwrapped it. */
export function dataOf(body: unknown): Record<string, unknown> | null {
  let value = body;
  while (isRecord(value) && isRecord(value.data)) {
    value = value.data;
  }
  return isRecord(value) ? value : null;
}

/** The page a wiki request answered with, or null when it holds none. */
export function wikiPageOf(body: unknown): WikiPage | null {
  const page = dataOf(body)?.document;
  return isRecord(page)
    ? {
        id: text(page.documentId),
        title: text(page.title),
        content: text(page.content),
        spoiler: page.isSpoilerPage === true,
      }
    : null;
}

/** The IDs of the wiki pages a text links to. */
export const wikiLinks = (markdown: string): Array<string> =>
  Array.from(markdown.matchAll(/\/__wiki\/([0-9a-f]+)/g), (link) => link[1]);

/** One page of a story's wiki. Rejects when it cannot be read. */
export async function readWikiPage(
  get: (path: string) => Promise<unknown>,
  id: string,
): Promise<WikiPage> {
  const page = wikiPageOf(await get(`/wiki/documents/${id}`));
  if (!page) {
    throw new Error('크랙이 위키 문서를 알 수 없는 형식으로 보냈습니다.');
  }
  return page;
}
