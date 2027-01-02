// The screen every chat shares: whom they learn and check with, and the pages of what they share.
import type { App } from '../../app.ts';
import { indexStatus } from '../../embed/semantic.ts';
import { decidable } from '../../room/destinations.ts';
import { crack } from '../../../../lib/crack.ts';
import { getAi } from '../../../../ai/src/api.ts';
import type { Ai, AiConnection } from '../../../../ai/src/api.ts';
import { LinkRow, Note, Section } from '../../../../lib/kit.tsx';
import { Fragment, h, useStored } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import {
  SHARED_TITLE,
  LEARN_TITLE,
  CONNECTION_LABEL,
  NO_AI,
  NOT_LEARNING,
  LEARN_NOW_LABEL,
  SAME_AS_LEARNING,
  REPLY_CHECK_LABEL,
  COLLECTIONS_TITLE,
  SEMANTIC_TITLE,
  ADVANCED_TITLE,
  STORED_TITLE,
} from '../words.ts';
import { advancedScreen } from './advanced.tsx';
import { WriterPicker } from './writer-picker.tsx';
import { indexLine, semanticScreen } from './semantic.tsx';
import { storedChatsScreen } from './stored-chats.tsx';
import { useLoaded, act, Page } from './page.tsx';
import type { SharedParams } from './page.tsx';
import {
  choiceOf,
  useCredentials,
  useLearnModel,
  useSemantic,
  selectionOf,
  storeModel,
} from './app-state.ts';
import { collectionsScreen } from './collections.tsx';

const EVERY_CHAT_LABEL = '모든 채팅에서 사용';
const EVERY_CHAT_NOTE = '직접 끈 채팅은 빼고 모두 씁니다.';
const AUTO_LABEL = '자동으로 배우기';
const DECIDER_TITLE = '판단 모델';
const DECIDER_NOTE =
  '지금 장면에 필요한 기억을 먼저 붙이고, 답변을 기억과 대조합니다. 학습과 다른 연결을 쓸 수 있습니다.';
const DECIDER_LABEL = '판단 모델 연결';
const DECIDER_LACKS = {
  model: '학습에 쓰는 연결에는 판단 모델이 없습니다. 다른 연결을 고르면 쓸 수 있습니다.',
  connection: '학습에 쓸 AI 연결을 아직 고르지 않았습니다. 다른 연결을 고르면 쓸 수 있습니다.',
};
const REPLY_CHECK_NOTE =
  '답변이 기억과 어긋나면 고친 문장을 답변 아래에 제안합니다. 반영하기 전에는 답변이 바뀌지 않습니다.';
const CORRECT_LACKS =
  '쓸 수 있는 모델이 없어 지금은 고친 문장을 만들지 못하고, 어긋난 기억만 알려 줍니다.';

/** The connection and decision model that put what a scene needs first and check replies, with the switch of that check and who corrects the replies. */
function Deciding(props: { app: App; ai: Ai; credentials: ReadonlyArray<AiConnection> }) {
  const { app, ai, credentials } = props;
  const { Switch } = crack();
  const learner = useLearnModel(app)?.credential;
  const decider = useStored(app.decider, () => app.decider.credential());
  const model = useStored(app.decider, () => app.decider.model());
  const checking = useStored(app.replyChecks, () => app.replyChecks.on());
  const deciding = decidable(credentials, decider || learner);
  const provider = deciding && ai.decisionProviderOf(deciding.provider);
  const any = ai.connections('decide').length > 0;
  return (
    <Section title={DECIDER_TITLE}>
      <Note text={DECIDER_NOTE} />
      {any ? (
        <ai.AiModelPicker
          operation="decide"
          selection={{
            connection: decider ? choiceOf(decider) : { kind: 'inherited' },
            model,
          }}
          inherited={{
            label: SAME_AS_LEARNING,
            // One that has no decision model is no mistake to mark in red, so the note below tells of it.
            choice: choiceOf(decidable(credentials, learner)?.id),
          }}
          labels={{
            connection: DECIDER_LABEL,
            model: '모델',
            defaultModel: `연결의 기본 판단 모델${provider ? ` (${ai.defaultDecisionModel(provider)})` : ''}`,
          }}
          onChange={(selection) => {
            const credential =
              selection.connection.kind === 'explicit' ? selection.connection.id : '';
            act(async () => {
              if (credential !== decider) {
                await app.decider.set(credential);
              }
              if (selection.model !== model) {
                await app.decider.setModel(selection.model);
              }
            });
          }}
        />
      ) : (
        <ai.AiConnectionRow
          operation="decide"
          label={DECIDER_LABEL}
          choice={choiceOf(decider)}
          onChange={() => {}}
        />
      )}
      {any && !decider && !deciding ? (
        <Note text={learner ? DECIDER_LACKS.model : DECIDER_LACKS.connection} />
      ) : null}
      <Switch
        label={REPLY_CHECK_LABEL}
        description={REPLY_CHECK_NOTE}
        disabled={!deciding}
        value={!!deciding && checking}
        onValueChange={(on) => act(() => app.replyChecks.set(on))}
      />
      {deciding && checking ? (
        <WriterPicker
          app={app}
          ai={ai}
          credentials={credentials}
          feature={app.replyChecks}
          labels={{
            connection: '교정 AI 연결',
            connectionDesc: '어긋난 답변과 최근 대화를 보내 고칠 문장을 받습니다.',
            model: '교정 모델',
          }}
          lacks={CORRECT_LACKS}
        />
      ) : null}
    </Section>
  );
}

/** What every chat shares: whether they use the plugin, whom they learn with, how they find memories, and whom their decision model checks ask. */
function Shared(props: SharedParams & { visits: number }) {
  const { app, chatId } = props;
  const { Switch } = crack();
  // The ai plugin as it runs, for the picker it hands out.
  const ai = app.ai && getAi();
  const chosen = useLearnModel(app);
  const byDefault = useStored(app.choices, () => app.choices.byDefault());
  const how = useStored(app.learning, () => app.learning.settings());
  const semantic = useSemantic(app);
  const { loaded, credentials } = useCredentials(app);
  const [kept] = useLoaded(async () => {
    await app.ready;
    return {
      chats: (await app.graph.stored()).length,
      collections: (await app.graph.collections()).length,
    };
  }, [props.visits]);
  const learner = chosen && credentials.find((each) => each.id === chosen.credential);
  const index = semantic && indexStatus(semantic, undefined);
  const found = index && indexLine(index);
  return (
    <Fragment>
      <Section>
        <Switch
          label={EVERY_CHAT_LABEL}
          description={EVERY_CHAT_NOTE}
          value={byDefault}
          onValueChange={(on) => act(() => app.choices.setDefault(on))}
        />
      </Section>
      <Section title={LEARN_TITLE}>
        {ai ? (
          <ai.AiModelPicker
            operation="generate"
            selection={selectionOf(chosen)}
            reasoningElsewhere
            consequence={loaded && chosen && !learner ? NOT_LEARNING : undefined}
            labels={{
              connection: CONNECTION_LABEL,
              connectionDesc: '끝난 대화를 보내 기억할 것을 뽑습니다. 요금이나 한도가 쓰입니다.',
              model: '모델',
              defaultModel: `연결의 기본 모델${learner?.defaultModel ? ` (${learner.defaultModel})` : ''}`,
            }}
            onChange={(selection, connection) => {
              if (connection) {
                storeModel(app, connection.id, selection);
              }
            }}
          />
        ) : (
          <Note text={NO_AI} />
        )}
        {learner ? (
          <Switch
            label={AUTO_LABEL}
            description={
              how.auto
                ? `끝난 턴이 ${how.turns}개 모일 때마다 배웁니다.`
                : `‘${LEARN_NOW_LABEL}’를 누를 때만 배웁니다.`
            }
            value={how.auto}
            onValueChange={(auto) => act(() => app.learning.setSettings({ auto }))}
          />
        ) : null}
      </Section>
      {index && found ? (
        <Section>
          <LinkRow
            label={SEMANTIC_TITLE}
            desc={
              index.kind === 'off'
                ? found.text
                : `${index.pack.title} · ${found.tone ? found.text : index.pack.cloud ? '클라우드에서 찾음' : '이 기기에서 찾음'}`
            }
            tone={found.tone}
            onPress={() => semanticScreen.open({ app, chatId })}
          />
        </Section>
      ) : null}
      {ai && loaded ? <Deciding app={app} ai={ai} credentials={credentials} /> : null}
      <Section title="관리">
        <LinkRow
          label={COLLECTIONS_TITLE}
          desc={kept ? `모음 ${kept.collections}개` : undefined}
          onPress={() => collectionsScreen.open({ app })}
        />
        <LinkRow
          label={STORED_TITLE}
          desc={
            kept ? `채팅 ${kept.chats}개${app.userFiles ? ' · 내보내기·가져오기' : ''}` : undefined
          }
          onPress={() => storedChatsScreen.open({ app })}
        />
        <LinkRow
          label={ADVANCED_TITLE}
          desc="배우는 방법, 프롬프트, 데이터 전송 대상"
          onPress={() => advancedScreen.open({ app })}
        />
      </Section>
    </Fragment>
  );
}

export const sharedScreen = defineScreen<SharedParams>('hyperthymesia/shared', (props) => (
  <Page
    {...props}
    title={SHARED_TITLE}
    content={(visits) => <Shared visits={visits} {...props.route.params} />}
  />
));
