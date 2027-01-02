// 저장된 기억: every chat with memories on this device, and the file that carries them.
import type { App, StoredChat } from '../../app.ts';
import { crack } from '../../../../lib/crack.ts';
import { ButtonRow, IconAction, LinkRow, Note, Section } from '../../../../lib/kit.tsx';
import { Fragment, h, useEffect, useState } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { RESET_TITLE, RESET_EFFECT, STORED_TITLE, whenOf } from '../words.ts';
import { memoryScreen } from './memory.tsx';
import { Backup } from './backup.tsx';
import { useLoaded, act, Page, RemoveIcon } from './page.tsx';

const CLEAR_NOTE = `${RESET_EFFECT} ‘자동으로 배우기’가 켜져 있으면 이 채팅을 다시 열 때 처음부터 배웁니다.`;
const GONE_TITLE = '크랙에서 찾을 수 없는 채팅';
const GONE_NOTE =
  '크랙에서 삭제했거나 다른 계정으로 만든 채팅입니다. 기억은 이 기기에 남아 있습니다.';
const REMOVE_TITLE = '이 채팅의 기억 삭제';
const REMOVE_NOTE =
  '이 채팅이 배운 기억과 직접 고친 기억, 변경 기록, 메시지에 붙여 보낸 기억의 기록, 고친 답변의 원본을 모두 지웁니다. 되돌릴 수 없습니다. 규칙 모음과 분기한 채팅을 포함한 다른 채팅의 기억은 그대로입니다.';

/** Whether Crack has a chat: not answered yet, yes, no, or it could not be asked. */
type Presence = 'asking' | 'here' | 'gone' | 'unknown';
interface Answer {
  presence: Presence;
  /** The name Crack gave, if it did. */
  name?: string;
}

/** How many chats Crack is asked about at once. */
const ASKS = 4;
/** How many memories a chat's row names. */
const NAMED_MEMORIES = 3;

/** A chat with memories on this device. Pressing it opens its memories, or their history when that is all it has left, and the button beside it forgets them. */
function StoredChatRow(props: {
  app: App;
  chat: StoredChat;
  presence: Presence;
  onForgotten: () => void;
}) {
  const { app, chat, presence } = props;
  const { chatId, memories } = chat;
  const { View } = crack();
  const name = chat.name || (presence === 'asking' ? '이름 확인 중' : '이름을 모르는 채팅');
  const counted = memories.length
    ? `배운 기억 ${memories.length}개`
    : '지금 기억 없음 · 변경 기록만 있음';
  const newest = memories.slice(-NAMED_MEMORIES).reverse().join(', ');
  const gone = presence === 'gone';
  const forget = async () => {
    const pressed = await crack().showDialog({
      title: gone ? REMOVE_TITLE : RESET_TITLE,
      description: `‘${name}’\n${gone ? REMOVE_NOTE : CLEAR_NOTE}`,
      primaryLabel: gone ? '삭제' : '초기화',
      secondaryLabel: '취소',
      backdropDismiss: false,
    });
    if (pressed === 'primary') {
      act(() => (gone ? app.remove(chatId) : app.clear(chatId)), props.onForgotten);
    }
  };
  return (
    <View row items="center" gap={8}>
      <View flex>
        <LinkRow
          label={name}
          desc={`${counted}${chat.at ? ` · ${whenOf(chat.at)}` : ''}${newest ? `\n${newest}` : ''}`}
          onPress={() =>
            memoryScreen.open({
              app,
              chatId,
              tab: memories.length ? 'list' : 'changes',
              listed: true,
            })
          }
        />
      </View>
      <IconAction icon={RemoveIcon} label={`${name}의 기억 지우기`} onPress={forget} />
    </View>
  );
}

/**
 * Every chat with memories on this device, those Crack no longer has apart. The list is the
 * device's own and shows at once; Crack is then asked for each chat's name, which also tells
 * whether it still has the chat. A chat it could not be asked about stays among the others.
 */
function StoredChats(props: { app: App; visits: number }) {
  const { app } = props;
  const { Button, Divider, View } = crack();
  const [chats, reload] = useLoaded(() => app.storedChats(), [props.visits]);
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(new Map());
  const [round, setRound] = useState(0);
  const loaded = chats !== null;
  useEffect(() => {
    if (!chats) {
      return;
    }
    let shown = true;
    const showing = () => shown;
    const note = (chatId: string, answer: Answer) =>
      setAnswers((before) => new Map(before).set(chatId, answer));
    const waiting = chats
      .map((chat) => chat.chatId)
      .filter((chatId) => !['here', 'gone'].includes(answers.get(chatId)?.presence ?? ''));
    waiting.forEach((chatId) => note(chatId, { presence: 'asking' }));
    const ask = async () => {
      while (showing() && waiting.length) {
        const [chatId] = waiting.splice(0, 1);
        const answer = await app.names.ask(chatId).then(
          (name): Answer => (name === null ? { presence: 'gone' } : { presence: 'here', name }),
          (): Answer => ({ presence: 'unknown' }),
        );
        if (showing()) {
          note(chatId, answer);
        }
      }
    };
    void Promise.all(Array.from({ length: ASKS }, ask));
    return () => {
      shown = false;
    };
  }, [loaded, round]);
  if (!chats) {
    return null;
  }
  const presenceOf = (chat: StoredChat) => answers.get(chat.chatId)?.presence ?? 'asking';
  const gone = chats.filter((chat) => presenceOf(chat) === 'gone');
  const others = chats.filter((chat) => presenceOf(chat) !== 'gone');
  const unknown = chats.filter((chat) => presenceOf(chat) === 'unknown').length;
  const rows = (listed: ReadonlyArray<StoredChat>) =>
    listed.map((chat, index) => (
      <View key={chat.chatId} gap={8}>
        {index ? <Divider /> : null}
        <StoredChatRow
          app={app}
          chat={{ ...chat, name: answers.get(chat.chatId)?.name || chat.name }}
          presence={presenceOf(chat)}
          onForgotten={reload}
        />
      </View>
    ));
  return (
    <Fragment>
      <Section title="채팅">
        {chats.length ? null : <Note text="이 기기에 기억이 저장된 채팅이 없습니다." />}
        {unknown ? (
          <Fragment>
            <Note text={`채팅 ${unknown}개가 크랙에 있는지 확인하지 못했습니다.`} tone="error" />
            <ButtonRow>
              <Button
                variant="outline"
                size="small"
                label="다시 확인"
                onPress={() => setRound(round + 1)}
              />
            </ButtonRow>
          </Fragment>
        ) : null}
        {rows(others)}
      </Section>
      {gone.length ? (
        <Section title={GONE_TITLE}>
          <Note text={GONE_NOTE} />
          {rows(gone)}
        </Section>
      ) : null}
    </Fragment>
  );
}

/** What the device keeps for every chat: their memories, and the file that carries them elsewhere. */
function Stored(props: { app: App; visits: number }) {
  const [imports, setImports] = useState(0);
  return (
    <Fragment>
      <Backup app={props.app} onImported={() => setImports((count) => count + 1)} />
      <StoredChats app={props.app} visits={props.visits + imports} />
    </Fragment>
  );
}

export const storedChatsScreen = defineScreen<{ app: App }>(
  'hyperthymesia/stored-chats',
  (props) => (
    <Page
      {...props}
      title={STORED_TITLE}
      content={(visits) => <Stored app={props.route.params.app} visits={visits} />}
    />
  ),
);
