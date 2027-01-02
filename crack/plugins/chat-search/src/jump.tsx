// Opening a chat at a message, with the words found highlighted, as Crack's own search in a chat does.
//
// In Crack:
//   - Both chat screens render ChatSearchProvider (module 7022), so what is added to its children is
//     inside the screen.
//   - useChatSearchAnchor().selectResult(row) (module 7116) loads the messages around the row's in
//     place of the newest ones and scrolls to it. It works on the chat in useChatSearchStore (module
//     4235), which the screen sets once it has the focus, and through the list that registered itself
//     for the screen (getAnchorLanding, module 7118). The chat is then as it is after the user closed
//     Crack's search: sending a message, or going to the newest one, reads the newest messages again.
//   - The list it scrolls holds the message with the ten before and after it, and has to draw it to
//     scroll to it. useAnchorLanding (module 7139) has the list draw them all at once, but only while
//     Crack's search is open. Otherwise the list draws ten, one too few.
//   - Images that load after that push the message away. For a row whose message is in the list
//     already, selectResult also keeps it in place for six seconds, or until the user drags, so each
//     jump selects its row again once it has landed.
//   - A row's highlights are the matches in the message's order. Each is found by its exact text.
import { crackExport, hookFunction } from '../../lib/modules.ts';
import { Fragment, h, useEffect, useState } from '../../lib/react.ts';
import type { Component, Node } from '../../lib/react.ts';
import type { Result } from './search.ts';
import { partsOf } from './search.ts';

const POLL_MS = 50;
/** How long a chat may take to open. */
const OPEN_MS = 20_000;
/**
 * How many messages the list draws at once for a jump, newest first: the ten after the message, the
 * message, and room for a story event's rows. Drawing all 21 makes a phone take a second longer.
 */
const DRAWN = 14;

interface Row {
  key: string;
  messageId: string;
  role: string;
  snippet: { text: string; highlightIndex: number; matches: ReadonlyArray<never> };
  snippetIndex: number;
  bodyHighlights: Array<{ occurrence: number; paint: boolean; text: string }>;
}

interface Jump {
  chatId: string;
  screen: string;
  row: Row;
  until: number;
}

type UseAnchor = () => { selectResult: (row: Row) => void };

/** The jump to make in the next chat screen that opens. */
let pending: Jump | undefined;
/** The jump being made, until it lands. Crack's own search in a chat never has one. */
let landing: Jump | undefined;

/** Opens the result's chat at its message. `text` is the whole message. False when Crack has no way to. */
export function openResult(result: Result, text: string, words: ReadonlyArray<string>): boolean {
  const navigation = crackExport<{ navigate(name: string, params: object): void }>('navigationRef');
  if (!navigation) {
    return false;
  }
  const screen = result.kind === 'episode' ? 'EpisodeChatScreen' : 'CharacterChatScreen';
  pending = {
    chatId: result.chatId,
    screen,
    row: {
      key: `${result.id}:0`,
      messageId: result.id,
      role: result.role,
      snippet: { text: result.snippet, highlightIndex: 0, matches: [] },
      snippetIndex: 0,
      bodyHighlights: partsOf(text, words)
        .filter(({ match }) => match)
        .map((part, occurrence) => ({ occurrence, paint: true, text: part.text })),
    },
    until: Date.now() + OPEN_MS,
  };
  navigation.navigate(screen, { characterId: result.workId, chatId: result.chatId });
  return true;
}

interface SearchState {
  chatId: string | null;
  /** Counts the times a chat's messages were replaced by those around a row's. */
  anchorWindowSeq: number;
  isAnchorPending: boolean;
  isLanding: boolean;
}

const searchState = (): SearchState | undefined =>
  crackExport<{ getState(): SearchState }>('useChatSearchStore')?.getState();

/** Whether the screen of the jump's chat is ready for it. */
const isReady = ({ chatId, screen }: Jump): boolean =>
  searchState()?.chatId === chatId &&
  !!crackExport<(name: string) => object | null>('getAnchorLanding')?.(screen) &&
  !!crackExport<UseAnchor>('useChatSearchAnchor');

function hasLanded({ chatId }: Jump): boolean {
  const state = searchState();
  return (
    state?.chatId === chatId &&
    state.anchorWindowSeq > 0 &&
    !state.isAnchorPending &&
    !state.isLanding
  );
}

/** Calls `then` once the jump has come so far, unless it takes too long. Returns what stops the wait. */
function waitFor(jump: Jump, isSo: (jump: Jump) => boolean, then: () => void): () => void {
  const timer = setInterval(() => {
    if (isSo(jump)) {
      then();
    } else if (Date.now() < jump.until) {
      return;
    }
    clearInterval(timer);
  }, POLL_MS);
  return () => clearInterval(timer);
}

function Land(props: { useAnchor: UseAnchor; jump: Jump }): Node {
  const { jump } = props;
  const { selectResult } = props.useAnchor();
  useEffect(() => {
    landing = jump;
    selectResult(jump.row);
    const stop = waitFor(jump, hasLanded, () => {
      landing = undefined;
      selectResult(jump.row);
    });
    return () => {
      stop();
      if (landing === jump) {
        landing = undefined;
      }
    };
  }, []);
  return null;
}

/** Makes the jump its screen was opened for. */
function PendingJump(): Node {
  const [ready, setReady] = useState<Jump | null>(null);
  useEffect(() => {
    const jump = pending;
    pending = undefined;
    return jump && waitFor(jump, isReady, () => setReady(jump));
  }, []);
  const useAnchor = ready && crackExport<UseAnchor>('useChatSearchAnchor');
  return useAnchor ? <Land useAnchor={useAnchor} jump={ready} /> : null;
}

interface Landing {
  /** "default" for the newest messages. */
  anchorListKey: string;
  initialNumToRender?: number;
}

/** Lets chat screens make the jumps. */
export function installJumps(api: Pick<PalacePluginApi, 'onCleanup'>): void {
  api.onCleanup(
    palace.react.wrapComponent<Component<{ children?: Node }>>('ChatSearchProvider', (Provider) => {
      return function ChatSearchJumps(props) {
        return h(
          Provider,
          props,
          <Fragment>
            {props.children}
            <PendingJump />
          </Fragment>,
        );
      };
    }),
  );
  hookFunction<{ useAnchorLanding: (options: object) => Landing }>(
    api,
    'useAnchorLanding',
    (exports) =>
      palace.patcher.after(exports, 'useAnchorLanding', (list) =>
        landing && list.anchorListKey !== 'default' && list.initialNumToRender === undefined
          ? { ...list, initialNumToRender: DRAWN }
          : undefined,
      ),
  );
}
