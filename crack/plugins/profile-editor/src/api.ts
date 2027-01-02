// What the plugin asks Crack's server for: stories to link a profile to, and the player's profiles.
import type { CrackImage } from '../../lib/story-cover.ts';
import type { CrackRequest } from '../../lib/crack-chat.ts';
import type { StoryLink } from './details.ts';

interface Story {
  _id: string;
  name: string;
  /** The cover of a story that has an upright one. Otherwise `profileImage` is its cover. */
  portraitImage?: CrackImage | null;
  profileImage?: CrackImage | null;
}

const RECENT_CHATS = 20;
const SEARCH_RESULTS = 20;

function linkOf({ _id, name, portraitImage, profileImage }: Story): StoryLink {
  const cover = portraitImage ?? profileImage;
  return { id: _id, name, image: cover?.w200 || cover?.origin || '' };
}

export type Api = ReturnType<typeof createApi>;

export function createApi(request: CrackRequest) {
  /** The order Crack sorts search results in at first, which its server names. */
  let sort: string | undefined;

  return {
    story: async (id: string): Promise<StoryLink> =>
      linkOf(await request<Story>('Crack', 'get', `/stories/${id}`)),

    /** The stories of the player's latest story chats, each once. */
    async recentStories(): Promise<Array<StoryLink>> {
      const { chats } = await request<{ chats: Array<{ story?: Story | null }> }>(
        'CrackGen',
        'get',
        '/v3/chats',
        { limit: RECENT_CHATS },
      );
      const stories = new Map(
        chats.flatMap(({ story }) => (story ? [[story._id, linkOf(story)] as const] : [])),
      );
      return [...stories.values()];
    },

    async searchStories(query: string): Promise<Array<StoryLink>> {
      if (sort === undefined) {
        const filters = await request<{ story: Array<{ value: string; isDefault?: boolean }> }>(
          'CrackPage',
          'get',
          '/search/sort-filters',
        );
        sort = filters.story.find(({ isDefault }) => isDefault)?.value;
      }
      const { contents } = await request<{ contents: Array<Story> }>(
        'Crack',
        'get',
        '/content/search',
        { query, type: 'story', sort, limit: SEARCH_RESULTS },
      );
      return contents.map(linkOf);
    },

    /** The player's own chat profiles, the latest created first. */
    async profileIds(): Promise<Array<string>> {
      const user = await request<{ _id: string }>('Crack', 'get', '/profiles');
      const { chatProfiles } = await request<{
        chatProfiles: Array<{ _id: string; createdAt: string }>;
      }>('Crack', 'get', `/profiles/${user._id}/chat-profiles`);
      return [...chatProfiles]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map(({ _id }) => _id);
    },
  };
}
