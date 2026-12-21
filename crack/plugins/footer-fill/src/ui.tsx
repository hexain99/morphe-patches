// The plugin's screen, opened for one chat from a row in that chat's settings screen: the chat's
// switch and what happened to its last reply, and, shared by every chat, the connection whose
// decision model judges and its threshold, and the writing model's connection and model. A Crack
// whose components cannot be found gets no row.
import { type Ai, SETTINGS_PLACE } from '../../ai/src/api.ts';
import {
  CHAT_SETTINGS_FIRST_TITLE,
  type ChatSettingItemProps,
  type ChatSettingTitleProps,
  useChatOfSettingsScreen,
  useCrackComponent,
} from '../../lib/chat-screen.ts';
import { crack, findDesignSystem } from '../../lib/crack.ts';
import { NumberRow, Note, Section } from '../../lib/kit.tsx';
import { type Component, Fragment, h, useEffect, useState } from '../../lib/react.ts';
import { defineScreen, type Navigation, ScreenPage } from '../../lib/screen.tsx';
import { type Filler, judgeChoice, type Settings, writerChoice } from './fill.ts';

export const TITLE = '잘린 하단 채우기';
const ROW_TITLE = '하단 채우기 설정';
const SWITCH = '이 채팅에서 잘린 하단 채우기';
const DEFAULT_MODEL = '기본 모델';

export interface SettingsStore {
  get(): Settings;
  set(change: Partial<Settings>): void;
}

function FooterFillScreen(props: {
  ai: Ai;
  filler: Filler;
  settings: SettingsStore;
  chatId: string;
  navigation: Navigation;
}) {
  const { ai, filler, chatId } = props;
  const { Switch } = crack();
  const [, setTick] = useState(0);
  const refresh = () => setTick((tick) => tick + 1);
  useEffect(() => filler.onChange(refresh), []);
  const settings = props.settings.get();
  const edit = (change: Partial<Settings>) => {
    props.settings.set(change);
    refresh();
  };
  const last = filler.last(chatId);
  const on = settings.chats.includes(chatId);

  return (
    <ScreenPage title={TITLE} navigation={props.navigation}>
      <Section>
        <Note text="응답이 길이 제한에 걸려 끝의 상태창 같은 하단이 잘리면, 판단 모델이 앞선 응답들과 비교해 잘렸는지 보고, 작성 모델이 잘린 뒤를 이어 써서 응답에 붙입니다. 켠 채팅에서만, 응답마다 판단 모델을 한 번 부르고 잘렸을 때만 작성 모델을 부릅니다." />
        <Switch
          accessibilityLabel={SWITCH}
          label={SWITCH}
          value={on}
          onValueChange={(next) =>
            edit({
              chats: next
                ? [...settings.chats.filter((id) => id !== chatId), chatId]
                : settings.chats.filter((id) => id !== chatId),
            })
          }
        />
      </Section>
      <Section title="최근 결과">
        <Note
          text={
            last
              ? `${new Date(last.at).toLocaleTimeString()} · ${last.text}`
              : '이 채팅에서 아직 살펴본 응답 없음.'
          }
          tone={last && last.tone !== 'plain' ? last.tone : undefined}
        />
      </Section>
      <Section>
        <Note text="아래 모델 설정은 모든 채팅에 함께 적용됩니다." />
      </Section>
      <Section title="판단 모델">
        <ai.AiConnectionRow
          operation="decide"
          choice={judgeChoice(settings)}
          label="판단할 연결"
          consequence="그동안은 응답마다 작성 모델이 직접 판단합니다."
          onChange={(_choice, connection) => {
            if (connection) edit({ decisionCredential: connection.id });
          }}
        />
        <NumberRow
          label="채울 확률 기준 (%)"
          value={settings.threshold}
          min={1}
          max={99}
          onChange={(threshold) => edit({ threshold })}
        />
      </Section>
      <Section title="작성 모델">
        <ai.AiModelPicker
          operation="generate"
          selection={{ connection: writerChoice(settings), model: settings.model }}
          labels={{ connection: '작성할 연결', model: '모델', defaultModel: DEFAULT_MODEL }}
          onChange={(selection, connection) =>
            edit({
              ...(selection.connection.kind === 'explicit' && connection
                ? { provider: connection.provider, credential: connection.id }
                : {}),
              model: selection.model,
            })
          }
        />
        <Note text={`API 키 등 연결 정보는 ${SETTINGS_PLACE}에서 등록합니다.`} />
      </Section>
    </ScreenPage>
  );
}

/** Adds the screen, and the row that opens it to the settings screens of chats. Returns the undo. */
export function installSettingsUi(ai: Ai, filler: Filler, settings: SettingsStore): () => void {
  const screen = defineScreen<{ chatId: string }>('footer-fill/settings', (props) => (
    <FooterFillScreen
      ai={ai}
      filler={filler}
      settings={settings}
      chatId={props.route.params.chatId}
      navigation={props.navigation}
    />
  ));
  const unregister = screen.register();
  const unwrap = palace.react.wrapComponent<Component<ChatSettingTitleProps>>(
    'ChatRoomSettingTitle',
    (Title) => {
      return function FooterFillChatSettingTitle(props) {
        const chat = useChatOfSettingsScreen();
        const Row = useCrackComponent<ChatSettingItemProps>('ChatRoomSettingItemMenu');
        if (!chat || !Row || !findDesignSystem() || props.title !== CHAT_SETTINGS_FIRST_TITLE)
          return <Title {...props} />;
        return (
          <Fragment>
            <Title title={TITLE} />
            <Row
              title={ROW_TITLE}
              type="arrow"
              onPress={() => screen.open({ chatId: chat.chatId })}
            />
            <Title {...props} />
          </Fragment>
        );
      };
    },
  );
  return () => {
    unwrap();
    unregister();
  };
}
