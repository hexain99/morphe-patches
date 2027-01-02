// 의미 검색: which encoder pack every chat finds memories by, and how close a memory must be.
import type { App } from '../../app.ts';
import { packBytes, STRICTNESSES } from '../../embed/packs.ts';
import type { Strictness } from '../../embed/packs.ts';
import { indexStatus } from '../../embed/semantic.ts';
import type { IndexStatus, PackState, Semantic, SemanticState } from '../../embed/semantic.ts';
import { crack, crackIcon } from '../../../../lib/crack.ts';
import type { IconProps } from '../../../../lib/crack.ts';
import { getAi } from '../../../../ai/src/api.ts';
import { IconAction, Note, Section, SliderRow } from '../../../../lib/kit.tsx';
import { Fragment, h } from '../../../../lib/react.ts';
import type { Component } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { CONNECTION_LABEL, SEMANTIC_TITLE } from '../words.ts';
import { act, Page, RemoveIcon } from './page.tsx';
import type { SharedParams } from './page.tsx';
import { choiceOf, useCredentials, useSemantic } from './app-state.ts';

const SEMANTIC_NOTE = '모델을 켜면 낱말 대신 뜻이 가까운 기억을 찾습니다. 모든 채팅에 적용됩니다.';
const STRICTNESS_LABEL = '기억을 떠올리는 기준';
/** Each strictness as its stop on the slider reads, and what it does. */
const STRICTNESS_WORDS: Record<Strictness, [label: string, effect: string]> = {
  loosest: [
    '아주 느슨',
    '뜻이 조금만 가까워도 떠올립니다. 빠뜨리는 기억은 가장 적지만 관계없는 기억이 자주 섞입니다.',
  ],
  looser: ['느슨', '기본보다 자주 떠올립니다. 관계없는 기억이 더 섞입니다.'],
  standard: [
    '기본',
    '필요한 기억을 되도록 빠뜨리지 않도록 모델마다 맞춘 기준입니다. 관계없는 기억이 섞일 수 있습니다.',
  ],
  stricter: ['엄격', '뜻이 더 가까워야 떠올립니다. 필요한 기억을 가끔 빠뜨릴 수 있습니다.'],
  strictest: [
    '아주 엄격',
    '뜻이 아주 가까울 때만 떠올립니다. 관계없는 기억은 가장 적지만 필요한 기억도 자주 빠뜨립니다.',
  ],
};

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))}MB`;

const DownloadIcon = crackIcon('downloadStroke');
const CancelIcon = crackIcon('cancelStroke');

/** Where a room's entries are in getting vectors of the chosen model, in a line without its name, and whether that is a problem. */
export function indexLine(status: IndexStatus): { text: string; tone?: 'error' } {
  switch (status.kind) {
    case 'off':
      return { text: '꺼짐 · 낱말로 찾음' };
    case 'paused':
      return { text: `멈춤 · ${status.why}`, tone: 'error' };
    case 'building':
      return { text: `준비 중 ${status.done}/${status.total} · 준비된 기억만 찾음` };
    case 'failed':
      return { text: `오류 · ${status.error}`, tone: 'error' };
    case 'ready':
      return { text: `준비 완료 · 기억 ${status.total}개를 의미 검색` };
    case 'stale':
      return { text: `기억 ${status.left}개 준비 전 · 준비된 기억만 찾음` };
    case 'changed':
      return { text: '모델이 바뀌어 다시 준비해야 함 · 채팅을 열면 준비' };
    case 'unknown':
      return { text: '채팅을 열면 준비 상태를 확인' };
  }
}

/**
 * One encoder pack to choose: with its download or removal when it runs on the device, or the
 * connection every chat sends it on when a provider runs it, and how the chosen one is doing.
 */
function PackChoice(props: {
  app: App;
  chatId?: string;
  semantic: Semantic;
  state: SemanticState;
  each: PackState;
}) {
  const { app, chatId, semantic, state, each } = props;
  const { Button, RadioItem, View } = crack();
  const { pack, installed, downloading, error } = each;
  const chosen = state.chosen === pack.id;
  const waiting = state.switchingTo === pack.id;
  // The ai plugin as it runs, for the rows it hands out.
  const ai = app.ai && getAi();
  const size = megabytes(packBytes(pack));
  const fetchable = state.source || installed;
  const [label, Icon, onPress]: [string, Component<IconProps>, () => void] =
    downloading !== null
      ? [`${pack.title} 받기 취소`, CancelIcon, () => semantic.cancel(pack.id)]
      : installed
        ? [`${pack.title} 삭제`, RemoveIcon, () => act(() => semantic.remove(pack.id))]
        : [
            `${pack.title} 내려받기`,
            DownloadIcon,
            () => (chosen ? semantic.retry(pack.id) : act(() => semantic.choose(pack.id))),
          ];
  const status = chosen ? indexStatus(state, chatId) : null;
  const line = status && status.kind !== 'failed' ? indexLine(status) : null;
  return (
    <View gap={8}>
      <View row items="center" gap={8}>
        <View flex>
          <RadioItem
            item={{
              value: pack.id,
              label: pack.title,
              description: pack.cloud
                ? pack.note
                : `${pack.note} ${downloading === null ? size : `받는 중 ${megabytes(downloading)} / ${size}`}`,
              disabled: !pack.cloud && !fetchable,
            }}
          />
        </View>
        {pack.cloud ? null : (
          <IconAction icon={Icon} label={label} disabled={!fetchable} onPress={onPress} />
        )}
      </View>
      {chosen || waiting || error ? (
        <View gap={8} style={{ paddingLeft: 28 }}>
          {line ? (
            <Note
              text={
                line.tone ? line.text : chatId === undefined ? '사용 중' : `이 채팅: ${line.text}`
              }
              tone={line.tone}
            />
          ) : null}
          {waiting && downloading !== null ? <Note text="다 받으면 이 모델로 바뀝니다." /> : null}
          {error ? (
            <Fragment>
              <Note text={error} tone="error" />
              <View row>
                <Button
                  variant="outline"
                  size="small"
                  label={`${pack.title} 다시 시도`}
                  onPress={() => semantic.retry(pack.id)}
                />
              </View>
            </Fragment>
          ) : null}
          {pack.cloud && ai ? (
            <ai.AiConnectionRow
              operation="embed"
              providers={pack.cloud.providers}
              choice={choiceOf(each.credential)}
              label={`${pack.title} ${CONNECTION_LABEL}`}
              desc={waiting ? '고르면 이 모델로 바뀝니다.' : undefined}
              onChange={(_choice, connection) => {
                if (connection) {
                  act(() => semantic.connect(pack.id, connection.id));
                }
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Which encoder pack every chat finds memories by, if any, and how close a memory must be. */
function SemanticSearch(props: SharedParams) {
  const { app } = props;
  const { RadioGroup, RadioItem } = crack();
  const state = useSemantic(app);
  const { semantic } = app;
  useCredentials(app);
  if (!semantic || !state) {
    return null;
  }
  const choices = (cloud: boolean) =>
    state.packs
      .filter((each) => !!each.pack.cloud === cloud)
      .map((each) => (
        <PackChoice key={each.pack.id} {...props} semantic={semantic} state={state} each={each} />
      ));
  const clouds = choices(true);
  return (
    <Fragment>
      <RadioGroup
        itemVariant="plain"
        gap={0}
        value={state.chosen}
        onChangeItem={(value) => act(() => semantic.choose(value || null))}
      >
        <Section>
          <Note text={SEMANTIC_NOTE} />
          <RadioItem
            item={{
              value: '',
              label: '사용 안 함',
              description: '같은 낱말이 나오는 기억을 찾습니다.',
            }}
          />
        </Section>
        <Section title="이 기기에서 찾기">
          <Note text="아무것도 밖으로 보내지 않습니다." />
          {state.available === false ? (
            <Note text="이 앱에는 내려받는 모델을 돌리는 부분이 들어 있지 않습니다." tone="error" />
          ) : null}
          {state.available && !state.source ? (
            <Note text="이 빌드에는 모델을 내려받을 주소가 정해져 있지 않습니다." tone="error" />
          ) : null}
          {state.available ? choices(false) : null}
        </Section>
        {clouds.length ? (
          <Section title="클라우드에서 찾기">
            <Note text="기억과 대화, 쓰던 메시지를 고른 AI 연결로 보냅니다." />
            {clouds}
          </Section>
        ) : null}
      </RadioGroup>
      {state.chosen ? (
        <Section>
          <SliderRow
            label={STRICTNESS_LABEL}
            value={state.strictness}
            options={STRICTNESSES.map((each) => [STRICTNESS_WORDS[each][0], each])}
            onChange={(strictness) => act(() => semantic.setStrictness(strictness))}
          />
          <Note text={STRICTNESS_WORDS[state.strictness][1]} />
        </Section>
      ) : null}
    </Fragment>
  );
}

export const semanticScreen = defineScreen<SharedParams>('hyperthymesia/semantic', (props) => (
  <Page
    {...props}
    title={SEMANTIC_TITLE}
    content={() => <SemanticSearch {...props.route.params} />}
  />
));
