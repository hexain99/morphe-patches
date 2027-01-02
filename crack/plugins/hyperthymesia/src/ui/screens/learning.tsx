// 배우기 on a room's screen: how far the room has learned, and learning now.
import type { ReviewReport } from '../../learn/learner.ts';
import { crack } from '../../../../lib/crack.ts';
import { getAi } from '../../../../ai/src/api.ts';
import { Note, Section } from '../../../../lib/kit.tsx';
import { h, useStored } from '../../../../lib/react.ts';
import { LEARN_TITLE, CONNECTION_LABEL, NO_AI, NOT_LEARNING, LEARN_NOW_LABEL } from '../words.ts';
import { act } from './page.tsx';
import type { RoomParams, Outcome } from './page.tsx';
import { choiceOf, useCredentials, useLearning } from './app-state.ts';

/** What a review did, for the player. */
export function reviewedText(done: ReviewReport): string {
  if (done.state === 'stopped') {
    return '멈췄습니다. 기억은 그대로입니다.';
  }
  if (done.state === 'failed') {
    return done.why;
  }
  const did = [
    done.characters && `인물 문장 ${done.characters}개를 고쳐 썼습니다.`,
    done.addresses && `호칭·말투 ${done.addresses}개를 대화에서 찾아 저장했습니다.`,
    done.added && `늘 붙는 기억에 ${done.added}개를 넣었습니다.`,
    done.removed && `늘 붙는 기억에서 ${done.removed}개를 뺐습니다.`,
  ].filter(Boolean);
  return `기억 ${done.read}개를 살펴봤습니다. ${did.length ? did.join(' ') : '바꿀 것이 없었습니다.'}`;
}

/** How far the room has learned, with learning what waits now, or the choice of an AI connection while there is none to learn with. */
export function Learning(props: RoomParams & { outcome: Outcome | null; onLearn: () => void }) {
  const { app, chatId, outcome } = props;
  const { Button, Progress, View } = crack();
  const { choice, status } = useLearning(app, chatId);
  const { auto } = useStored(app.learning, () => app.learning.settings());
  const { loaded, credentials } = useCredentials(app);
  const ai = app.ai && getAi();
  if (!ai) {
    return (
      <Section title={LEARN_TITLE}>
        <Note text={NO_AI} />
      </Section>
    );
  }
  if (!loaded) {
    return null;
  }
  if (!choice || !credentials.some((each) => each.id === choice.credential)) {
    return (
      <Section title={LEARN_TITLE}>
        <ai.AiConnectionRow
          operation="generate"
          label={CONNECTION_LABEL}
          desc={`${auto ? '고르면 대화에서 배우기 시작합니다.' : '고르면 ‘지금 배우기’를 누를 때 배웁니다.'} 모든 채팅에 적용되고, 그 연결의 요금이나 한도가 쓰입니다.`}
          choice={choiceOf(choice?.credential)}
          consequence={choice || !credentials.length ? NOT_LEARNING : undefined}
          onChange={(_choice, connection) => {
            if (connection) {
              act(() => app.learning.setModel({ credential: connection.id, model: '' }));
            }
          }}
        />
      </Section>
    );
  }
  const { run, review } = status;
  const learning = !review && (!!run || status.state === 'working');
  const stopping = review?.stopped || run?.stopped;
  const caughtUp = status.state === 'idle' && status.through > 0 && !status.waiting;
  const reached =
    status.state !== 'idle'
      ? status.note
      : caughtUp
        ? `메시지 ${status.through}개까지 모두 배웠습니다.`
        : `메시지 ${status.through}개까지 배웠고, 끝난 턴 ${status.waiting}개가 기다립니다.${auto ? '' : ' 자동으로 배우기는 꺼져 있습니다.'}`;
  const [done, total, told] = review
    ? [
        review.done,
        review.total,
        review.total
          ? `${review.total}번 중 ${review.done}번 살펴봤습니다. 끝까지 살펴본 뒤 한꺼번에 저장합니다.`
          : '살펴볼 기억을 세는 중입니다.',
      ]
    : run
      ? [
          run.learned,
          run.total,
          run.total
            ? `끝난 턴 ${run.total}개 중 ${run.learned}개를 배웠습니다.`
            : '배울 턴을 세는 중입니다.',
        ]
      : [0, 0, ''];
  return (
    <Section title={LEARN_TITLE}>
      {told ? (
        <View gap={6}>
          <Progress value={total ? (100 * done) / total : 0} />
          <Note text={told} />
        </View>
      ) : learning ? (
        <Note text="배우는 중입니다." />
      ) : reached ? (
        <Note text={reached} tone={status.state === 'idle' ? undefined : 'error'} />
      ) : null}
      <Button
        variant="outline"
        size="default"
        fullWidth
        label={
          told
            ? stopping
              ? '멈추는 중...'
              : '멈추기'
            : learning
              ? '배우는 중...'
              : LEARN_NOW_LABEL
        }
        disabled={told ? !!stopping : learning || caughtUp}
        onPress={told ? () => app.learner.stop(chatId) : props.onLearn}
      />
      {outcome && !told && !learning ? (
        <Note text={outcome.text} tone={outcome.ok ? 'ok' : 'error'} />
      ) : null}
    </Section>
  );
}
