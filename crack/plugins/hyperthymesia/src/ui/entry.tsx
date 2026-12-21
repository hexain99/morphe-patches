// Where the plugin's screens open from: a row in the settings screen of a solo story chat, which
// opens them for that chat, and a row in Crack's own settings, which opens what every chat shares.
// Character chats get no row yet, and a party chat's settings screen names no chat, so it gets none
// either. A Crack whose components cannot be found gets no row.
import type { App } from '../app.ts';
import {
  CHAT_SETTINGS_FIRST_TITLE,
  type ChatSettingItemProps,
  type ChatSettingTitleProps,
  useChatOfSettingsScreen,
  useCrackComponent,
} from '../../../lib/chat-screen.ts';
import { SETTINGS_TITLE } from '../../../ai/src/api.ts';
import { findDesignSystem } from '../../../lib/crack.ts';
import { type Component, Fragment, h } from '../../../lib/react.ts';
import { registerSettingRow } from '../../../lib/setting-list.ts';
import { openRoom, openShared, registerScreens, SHARED_TITLE, UI_TITLE } from './screens.tsx';

const ROW_TITLE = 'Hyperthymesia 설정';

/**
 * Adds the plugin's screens, the row that opens a chat's to the settings screens of story chats, and
 * the row that opens the shared one to Crack's settings, under the AI connections'. Returns the undo.
 */
export function installSettingsUi(app: App): () => void {
  const unregister = registerScreens();
  const unwrap = palace.react.wrapComponent<Component<ChatSettingTitleProps>>(
    'ChatRoomSettingTitle',
    (Title) => {
      return function HyperthymesiaChatSettingTitle(props) {
        const chat = useChatOfSettingsScreen();
        const Row = useCrackComponent<ChatSettingItemProps>('ChatRoomSettingItemMenu');
        if (
          chat?.kind !== 'episode' ||
          !Row ||
          !findDesignSystem() ||
          props.title !== CHAT_SETTINGS_FIRST_TITLE
        )
          return <Title {...props} />;
        return (
          <Fragment>
            <Title title={UI_TITLE} />
            <Row title={ROW_TITLE} type="arrow" onPress={() => openRoom(app, chat.chatId)} />
            <Title {...props} />
          </Fragment>
        );
      };
    },
  );
  const unlist = registerSettingRow(SHARED_TITLE, () => openShared(app), SETTINGS_TITLE);
  return () => {
    unlist();
    unwrap();
    unregister();
  };
}
