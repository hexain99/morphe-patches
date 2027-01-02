// 고급 설정: how rooms learn, who writes search queries, the prompts, and what is sent where.
import type { App } from '../../app.ts';
import { PROMPTS } from '../../prompts.ts';
import { KINDS as SENT, writingConnection } from '../../room/destinations.ts';
import type { Destinations } from '../../room/destinations.ts';
import { crack } from '../../../../lib/crack.ts';
import { getAi } from '../../../../ai/src/api.ts';
import type { Ai, AiConnection } from '../../../../ai/src/api.ts';
import { Note, NumberRow, Section } from '../../../../lib/kit.tsx';
import { Fragment, h, useStored } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { LEARN_TITLE, SEMANTIC_TITLE, ADVANCED_TITLE, SENT_LABELS, FEATURES } from '../words.ts';
import { WriterPicker } from './writer-picker.tsx';
import { PromptRow } from './prompt.tsx';
import { act, Page } from './page.tsx';
import {
  useCredentials,
  useLearnModel,
  useSemantic,
  selectionOf,
  storeModel,
} from './app-state.ts';

const TURNS_LABEL = '몇 턴마다 배울지(턴)';
const AGENT_LABEL = '에이전트 학습';
const AGENT_NOTE =
  'AI가 기억을 직접 찾아보며 배웁니다. 요청 횟수 제한이 없어 시간과 요금이 더 들 수 있습니다.';
const REWRITE_LACKS = '쓸 수 있는 모델이 없어 지금은 검색문을 만들지 않습니다.';
const PROMPTS_TITLE = '프롬프트';

/** Each AI connection and model that is sent something, with what it gets and for which features, as the choices are now. */
function Sent(props: { sent: Destinations }) {
  const { Typo, View } = crack();
  const receivers = new Map<string, { name: string; data: Set<string>; features: Set<string> }>();
  for (const what of SENT) {
    for (const { credential, feature, model } of props.sent[what]) {
      const key = `${credential.id}:${model}`;
      const receiver = receivers.get(key) ?? {
        name: `${credential.name} · ${model || credential.defaultModel || '연결의 기본 모델'}`,
        data: new Set(),
        features: new Set(),
      };
      receivers.set(key, receiver);
      receiver.data.add(SENT_LABELS[what]);
      // Every check sends the memories it asks about, and is named for what else it sends.
      if (feature !== 'checks') {
        receiver.features.add(FEATURES[feature]);
      }
    }
  }
  return (
    <Fragment>
      {[...receivers].map(([key, { name, data, features }]) => (
        <View key={key} bg="secondary" rounded={12} ph={14} pv={12} gap={4}>
          <Typo size="xs" weight="medium">
            {name}
          </Typo>
          <Note text={[...data].join(', ')} />
          <Note text={`쓰는 기능: ${[...features].join(', ')}`} />
        </View>
      ))}
      <Note
        text={
          receivers.size
            ? '여기에 없는 것은 이 기기 밖으로 나가지 않습니다.'
            : '아무것도 보내지 않습니다.'
        }
      />
    </Fragment>
  );
}

/** Whether drafts are turned into search queries, and once they are, who writes them. */
function RewriteSection(props: { app: App; ai: Ai; credentials: ReadonlyArray<AiConnection> }) {
  const { app, ai, credentials } = props;
  const { Switch } = crack();
  const learn = useLearnModel(app);
  const on = useStored(app.rewriting, () => app.rewriting.on());
  const chosen = useStored(app.rewriting, () => app.rewriting.model()) ?? learn;
  const writer = writingConnection(credentials, chosen);
  const receiver = writer ? `(${writer.name} · ${chosen?.model || writer.defaultModel})` : '';
  return (
    <Section title={SEMANTIC_TITLE}>
      <Switch
        label={FEATURES.rewrite}
        value={on}
        description={`의미 검색을 쓸 때 입력을 잠시 멈추면 쓰던 메시지와 최근 메시지 최대 6개를 AI 모델${receiver}에 보내 검색문을 만듭니다. 원문도 함께 검색하며, 요청마다 비용이 들 수 있습니다.`}
        onValueChange={(next) => act(() => app.rewriting.set(next))}
      />
      {on ? (
        <WriterPicker
          app={app}
          ai={ai}
          credentials={credentials}
          feature={app.rewriting}
          labels={{
            connection: '검색문 AI 연결',
            model: '검색문 모델',
            reasoning: '검색문 추론 강도',
          }}
          lacks={REWRITE_LACKS}
        />
      ) : null}
    </Section>
  );
}

/** What has a good default: how rooms learn, the prompts, and where the features send what. */
function Advanced(props: { app: App }) {
  const { app } = props;
  const { Switch } = crack();
  const ai = app.ai && getAi();
  const chosen = useLearnModel(app);
  const how = useStored(app.learning, () => app.learning.settings());
  useStored(app.decider, () => app.decider.credential() + app.decider.model());
  useStored(app.replyChecks, () => app.replyChecks.on());
  useStored(app.replyChecks, () => app.replyChecks.model());
  useStored(app.rewriting, () => app.rewriting.on());
  useStored(app.rewriting, () => app.rewriting.model());
  useSemantic(app);
  const { credentials } = useCredentials(app);
  return (
    <Fragment>
      {ai ? (
        <Section title={LEARN_TITLE}>
          {chosen ? (
            <ai.AiReasoningRow
              selection={selectionOf(chosen)}
              onChange={(selection) => storeModel(app, chosen.credential, selection)}
            />
          ) : null}
          {how.auto ? (
            <NumberRow
              label={TURNS_LABEL}
              value={how.turns}
              min={1}
              max={20}
              onChange={(turns) => act(() => app.learning.setSettings({ turns }))}
            />
          ) : null}
          {app.agentic ? (
            <Switch
              label={AGENT_LABEL}
              description={AGENT_NOTE}
              value={how.agent}
              onValueChange={(agent) => act(() => app.learning.setSettings({ agent }))}
            />
          ) : null}
        </Section>
      ) : null}
      {ai && credentials.some((each) => each.supports.includes('generate')) ? (
        <RewriteSection app={app} ai={ai} credentials={credentials} />
      ) : null}
      <Section title={PROMPTS_TITLE}>
        {PROMPTS.filter((name) => ai || name === 'note').map((name) => (
          <PromptRow key={name} app={app} name={name} />
        ))}
      </Section>
      <Section title="데이터 전송 대상">
        <Sent sent={app.destinations()} />
      </Section>
    </Fragment>
  );
}

export const advancedScreen = defineScreen<{ app: App }>('hyperthymesia/advanced', (props) => (
  <Page
    {...props}
    title={ADVANCED_TITLE}
    content={(visits) => <Advanced key={visits} {...props.route.params} />}
  />
));
