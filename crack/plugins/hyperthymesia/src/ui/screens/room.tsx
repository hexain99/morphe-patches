// The screen of one chat: whether it uses the plugin, how far it has learned, and its pages.
import { indexStatus } from '../../embed/semantic.ts';
import { LEARNED_SOURCE } from '../../store/view.ts';
import { crack, crackIcon, findBottomSheet, showToast } from '../../../../lib/crack.ts';
import { IconAction, LinkRow, Note, Section } from '../../../../lib/kit.tsx';
import { h, useMemo, useRef, useState } from '../../../../lib/react.ts';
import { defineScreen, ScreenPage, useVisits } from '../../../../lib/screen.tsx';
import type { Navigation } from '../../../../lib/screen.tsx';
import { errorMessage } from '../../../../lib/util.ts';
import {
  UI_TITLE,
  REVIEW_TITLE,
  ASK_TITLE,
  COLLECTIONS_TITLE,
  MEMORY_TITLE,
  SEMANTIC_TITLE,
  RESET_TITLE,
  RESET_EFFECT,
} from '../words.ts';
import { sharedScreen } from './shared.tsx';
import { memoryScreen } from './memory.tsx';
import { loadMemory } from './memory-list.tsx';
import { indexLine, semanticScreen } from './semantic.tsx';
import { useLoaded, act } from './page.tsx';
import type { RoomParams, Outcome } from './page.tsx';
import { useCredentials, useOwned, useLearning, useSemantic } from './app-state.ts';
import { ActionSheet } from './action-sheet.tsx';
import type { PageAction } from './action-sheet.tsx';
import { reviewedText, Learning } from './learning.tsx';
import { collectionsScreen } from './collections.tsx';
import { askScreen } from './ask.tsx';

const SHARED_ROW = '모든 채팅 설정';

const OPT_IN_LABEL = '이 채팅에서 사용';
const OPT_IN_NOTE = '대화를 기억해 두었다가, 필요한 기억을 메시지에 붙여 보냅니다.';
const UNATTACHED_NOTE =
  '지금은 메시지에 기억을 붙이지 않습니다. 채팅방 설정의 ‘붙일 내용과 순서’에서 켤 수 있습니다.';
const MORE_LABEL = '더 보기';
const REVIEW_NOTE =
  'AI가 저장된 기억을 모두 읽고 정리합니다. 기억 100개마다 한 번, 호칭·말투를 저장하지 않던 때의 대화는 약 4만 자마다 한 번 요청합니다.';

const MoreIcon = crackIcon('moreHStroke');

interface RoomState {
  learned: number;
  rules: number;
  pinned: number;
}

function Room(props: RoomParams & { navigation: Navigation }) {
  const { app, chatId, navigation } = props;
  const { NavigationHeader, Switch } = crack();
  const visits = useVisits(navigation);
  const owned = useOwned(app, chatId);
  const { choice, status } = useLearning(app, chatId);
  const { credentials } = useCredentials(app);
  const [state, reload] = useLoaded(async (): Promise<RoomState> => {
    await app.ready;
    const pins = await app.graph.pins(chatId);
    const { entries } = await app.view(chatId);
    const learned = entries.filter((entry) => entry.source === LEARNED_SOURCE).length;
    return { learned, rules: entries.length - learned, pinned: pins.size };
  }, [status.through, visits]);
  const semantic = useSemantic(app);
  const found = semantic && indexLine(indexStatus(semantic, chatId));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [opening, setOpening] = useState(false);
  const pending = useRef(false);
  const openMemory = () => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setOpening(true);
    const done = () => {
      pending.current = false;
      setOpening(false);
    };
    loadMemory(app, chatId).then(
      (loaded) => {
        done();
        memoryScreen.open({ app, chatId, loaded });
      },
      (error: unknown) => {
        done();
        showToast(errorMessage(error), 'error');
      },
    );
  };
  const learnNow = () => {
    setOutcome(null);
    act(() =>
      app.learner.all(chatId).then(({ stopped, stored }) =>
        setOutcome({
          text: `${stopped ? '멈췄습니다. ' : ''}기억 ${stored}개를 저장했습니다.`,
          ok: true,
        }),
      ),
    );
  };
  const review = () => {
    if (!owned || !choice || !credentials.some((each) => each.id === choice.credential)) {
      return showToast('AI 연결을 고르고 이 채팅에서 켜면 할 수 있습니다.', 'error');
    }
    if (status.run || status.review || status.state === 'working') {
      return showToast('배우기가 끝나면 할 수 있습니다.', 'error');
    }
    setOutcome(null);
    act(() =>
      app.learner
        .review(chatId)
        .then((done) => setOutcome({ text: reviewedText(done), ok: done.state !== 'failed' })),
    );
  };
  const reset = async () => {
    const relearns = owned && choice?.auto;
    const pressed = await crack().showDialog({
      title: '기억을 초기화할까요?',
      description: `${RESET_EFFECT}${relearns ? ' 그 뒤 대화를 처음부터 다시 배웁니다.' : ''}`,
      primaryLabel: '초기화',
      secondaryLabel: '취소',
      backdropDismiss: false,
    });
    if (pressed === 'primary') {
      setOutcome(null);
      act(() => app.reset(chatId), reload);
    }
  };
  const actions: ReadonlyArray<PageAction> = [
    ...(app.ai ? [{ label: REVIEW_TITLE, desc: REVIEW_NOTE, onPress: review }] : []),
    { label: RESET_TITLE, destructive: true, onPress: () => void reset() },
  ];
  const sheet = useMemo(findBottomSheet, []);
  const [more, setMore] = useState(false);
  return (
    <ScreenPage
      title={UI_TITLE}
      navigation={navigation}
      header={
        <NavigationHeader
          variant="modal"
          title={UI_TITLE}
          divider
          onBackPress={() => navigation.goBack()}
          RightSlot={
            sheet ? (
              <IconAction
                icon={MoreIcon}
                size="large"
                iconColor="primary"
                label={MORE_LABEL}
                onPress={() => setMore(true)}
              />
            ) : undefined
          }
        />
      }
    >
      <Section>
        <Switch
          label={OPT_IN_LABEL}
          description={OPT_IN_NOTE}
          disabled={owned === undefined}
          value={!!owned}
          onValueChange={(value) => act(() => app.choices.set(chatId, value), reload)}
        />
        {owned && !app.delivery.reminds(chatId) ? <Note text={UNATTACHED_NOTE} /> : null}
      </Section>
      {owned ? <Learning app={app} chatId={chatId} outcome={outcome} onLearn={learnNow} /> : null}
      <Section title="기억">
        <LinkRow
          label={MEMORY_TITLE}
          desc={
            state
              ? state.learned || state.rules
                ? `배운 기억 ${state.learned}개 · 규칙 ${state.rules}개`
                : '아직 배운 기억이 없습니다.'
              : undefined
          }
          loading={opening}
          onPress={openMemory}
        />
        {app.asker ? (
          <LinkRow
            label={ASK_TITLE}
            desc="AI가 이 채팅의 기억을 찾아보고 답합니다."
            onPress={() => askScreen.open({ app, chatId })}
          />
        ) : null}
        <LinkRow
          label={COLLECTIONS_TITLE}
          desc={state ? `사용 중 ${state.pinned}개` : undefined}
          onPress={() => collectionsScreen.open({ app, chatId })}
        />
        {found?.tone ? (
          <LinkRow
            label={SEMANTIC_TITLE}
            desc={found.text}
            tone={found.tone}
            onPress={() => semanticScreen.open({ app, chatId })}
          />
        ) : null}
      </Section>
      <Section>
        <LinkRow
          label={SHARED_ROW}
          desc="학습 모델, 의미 검색, 판단 모델"
          onPress={() => sharedScreen.open({ app, chatId })}
        />
      </Section>
      {sheet ? null : (
        <Section>
          {actions.map((action) => (
            <LinkRow
              key={action.label}
              label={action.label}
              desc={action.desc}
              onPress={action.onPress}
            />
          ))}
        </Section>
      )}
      {sheet && more ? (
        <ActionSheet sheet={sheet} actions={actions} onClosed={() => setMore(false)} />
      ) : null}
    </ScreenPage>
  );
}

export const roomScreen = defineScreen<RoomParams>('hyperthymesia/room', (props) => (
  <Room {...props.route.params} navigation={props.navigation} />
));
