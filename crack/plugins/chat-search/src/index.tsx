// Searches the messages of all the account's story and character chats at once. Crack's own search
// covers one chat, and its server takes one search every two seconds, so the plugin keeps the text
// of every message in its database (sync.ts) and searches there (search.ts). A button in the header
// of the chat list opens the search screen (screen.tsx), and a result opens its chat at the message
// (jump.tsx).
//
// In Crack, ChatRoomListScreen (module 6307) is the 채팅 tab, whose NavigationHeader has 설정 as its
// RightSlot.
import { crack, crackIcon, findDesignSystem } from '../../lib/crack.ts';
import { nativeCrackRequest, watchMessageChanges } from '../../lib/crack-chat.ts';
import { openDatabase } from '../../lib/database.ts';
import { cloneElement, h, isElement, replaceElement, wrapFunction } from '../../lib/react.ts';
import { errorMessage } from '../../lib/util.ts';
import { searchApi } from './api.ts';
import { installJumps } from './jump.tsx';
import { migrations } from './migrations.ts';
import { SEARCH_LABEL, searchScreen } from './screen.tsx';
import { searchStore } from './store.ts';
import { noteChange } from './sync.ts';

const SearchIcon = crackIcon('searchStroke');

palace.plugin({
  id: 'chat-search',
  name: 'Chat search',

  init({ onCleanup, db, logger }) {
    const { orm, ready } = openDatabase(db, migrations);
    const onError = (message: string) => logger.error(message);
    const store = searchStore(searchApi(nativeCrackRequest()), orm, ready, onError);
    const screen = searchScreen(store, orm, onError);
    onCleanup(() => store.stop());
    onCleanup(screen.register());
    installJumps({ onCleanup });
    onCleanup(
      watchMessageChanges((chatId, messageId) => {
        ready
          .then(() => noteChange(orm, chatId, messageId))
          .catch((error: unknown) => onError(`Cannot note a change: ${errorMessage(error)}`));
      }),
    );
    onCleanup(
      wrapFunction('ChatRoomListScreen', (ChatRoomListScreen) => {
        // Crack's screen renders as part of this component, hooks and all, so its header can be changed.
        return function SearchableChatRoomList(props: object) {
          const list = ChatRoomListScreen(props);
          if (!findDesignSystem()) {
            return list;
          }
          const { Pressable, ThemedIcon, View } = crack();
          return (
            replaceElement(
              list,
              (element) => isElement(element.props.RightSlot),
              (header) => {
                const { RightSlot: settings } = header.props;
                return cloneElement(header, {
                  RightSlot: (
                    <View row items="center" gap={16}>
                      <Pressable
                        accessibilityLabel={SEARCH_LABEL}
                        accessibilityRole="button"
                        hitSlop={8}
                        onPress={() => screen.open()}
                      >
                        <ThemedIcon icon={SearchIcon} color="lineGray2" size={24} />
                      </Pressable>
                      {isElement(settings) ? settings : null}
                    </View>
                  ),
                });
              },
            ) ?? list
          );
        };
      }),
    );
  },
});
