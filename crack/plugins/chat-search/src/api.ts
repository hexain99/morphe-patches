// What the plugin reads with Crack's API client: the account, its chats, and their messages.
import type { ChatKind } from '../../lib/chat-screen.ts';
import { BASES, markdownOf, withDirections } from '../../lib/crack-chat.ts';
import type { CrackRequest, CrackRoom, MessagePage } from '../../lib/crack-chat.ts';
import { cursorTrail } from '../../lib/util.ts';

/** The most chats Crack lists at once. */
const CHATS_LIMIT = 40;
const MESSAGES_LIMIT = 200;

export interface ListedChat {
  id: string;
  kind: ChatKind;
  workId: string;
  work: string;
  title: string;
  messagedAt: string;
}

export interface ReadMessage {
  id: string;
  role: string;
  text: string;
}

type Listed = CrackRoom & { messagedAt?: string };

const toChat =
  (kind: ChatKind) =>
  ({ _id, title, story, character, messagedAt }: Listed): ListedChat => {
    const work = story ?? character;
    return {
      id: _id,
      kind,
      workId: work?._id ?? '',
      work: work?.name ?? '',
      title: title?.trim() || work?.name || '',
      messagedAt: messagedAt ?? '',
    };
  };

export type SearchApi = ReturnType<typeof searchApi>;

export function searchApi(request: CrackRequest) {
  async function list(path: string, kind: ChatKind): Promise<Array<ListedChat>> {
    const found: Array<ListedChat> = [];
    const follow = cursorTrail();
    let cursor: string | undefined;
    for (;;) {
      const { chats, characterChats, nextCursor } = await request<{
        chats?: Array<Listed>;
        characterChats?: Array<Listed>;
        nextCursor?: string | null;
      }>('CrackGen', 'get', path, {
        limit: CHATS_LIMIT,
        ...(cursor === undefined ? null : { cursor }),
      });
      found.push(...(chats ?? characterChats ?? []).map(toChat(kind)));
      if (!nextCursor) {
        return found;
      }
      follow(nextCursor);
      cursor = nextCursor;
    }
  }

  return {
    async account(): Promise<string> {
      return (await request<{ _id: string }>('Crack', 'get', '/profiles'))._id;
    },

    /** Every story and character chat of the account. */
    async chats(): Promise<Array<ListedChat>> {
      const lists = await Promise.all([
        list('/v3/chats', 'episode'),
        list('/character-chats', 'character'),
      ]);
      return lists.flat();
    },

    /** A page of a chat's messages that have text, newest first. */
    async messages(
      chat: Pick<ListedChat, 'id' | 'kind'>,
      cursor: string | undefined,
    ): Promise<{ messages: Array<ReadMessage>; cursor: string | undefined }> {
      const page = await request<MessagePage>(
        'CrackGen',
        'get',
        `${BASES[chat.kind](chat.id)}/messages`,
        {
          limit: MESSAGES_LIMIT,
          sortOrder: 'desc',
          ...(cursor === undefined ? null : { cursor }),
        },
      );
      return {
        messages: withDirections(page.messages)
          .map((row) => ({ id: row._id, role: row.role, text: markdownOf(row) }))
          .filter(({ text }) => text),
        cursor: page.nextCursor || undefined,
      };
    },
  };
}
