// What the settings screen says of the features that use the connections (features.ts) and of the
// session's usage (usage.ts), as lines of text: a feature's line under its connection, the warning
// before a connection is removed, and a usage row's counts. summary-ui.tsx draws them.
import type { AiOperation, AiResolution } from './connections.ts';
import type { FeatureUse, RegisteredFeature } from './features.ts';
import type { UsageRow } from './usage.ts';

export const USAGE_TITLE = '이번 실행의 사용량';
/** Said wherever features are listed, so a connection without any is not taken for unused. */
export const COVERAGE =
  '지금 실행 중인 플러그인이 등록한 기능만 표시함. 꺼져 있거나 등록하지 않는 플러그인이 쓰는 연결은 여기 보이지 않음.';

const OPERATIONS: Record<AiOperation, string> = {
  generate: '작성',
  decide: '판단',
  embed: '임베딩',
};

export const featureName = (feature: RegisteredFeature): string =>
  `${feature.plugin.name} · ${feature.label}`;

/** Whether a feature sends, as far as its registration tells: not while it is off, and not while no chat turned it on. */
function sending(feature: RegisteredFeature): string {
  if (feature.enabled === false) return '꺼져 있음: 연결만 정해져 있고 보내지 않음';
  if (!feature.chats) return '';
  if (feature.chats.enabled === undefined) return '켠 채팅에서만 보냄';
  return feature.chats.enabled
    ? `켠 채팅 ${feature.chats.enabled}개에서만 보냄`
    : '켠 채팅 없음: 연결만 정해져 있고 보내지 않음';
}

/** What a feature asks and sends, in a line: its operation and model, how the connection was chosen, what goes out, and from where. */
export function featureDetails({ feature, resolution }: FeatureUse): string {
  const chosen = feature.inherited
    ? feature.inherited
    : feature.choice.kind === 'automatic'
      ? '자동 선택 (첫 연결)'
      : '';
  return [
    `${OPERATIONS[feature.operation]} · ${feature.model ? `모델 ${feature.model}` : '기본 모델'}`,
    chosen,
    feature.sends.length ? `보내는 것: ${feature.sends.join(', ')}` : '',
    sending(feature),
    resolution.ok ? '' : resolution.reason,
    feature.settings?.place ? `바꾸는 곳: ${feature.settings.place}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** What removing a connection does to the features that use it, for the dialog that asks first. */
export function removalWarning(
  name: string,
  affected: readonly { feature: RegisteredFeature; after: AiResolution }[],
): string {
  const question = `[${name}] 연결을 삭제할까요?`;
  if (!affected.length)
    return `${question} 실행 중인 플러그인이 등록한 기능 중에는 이 연결을 쓰는 것이 없음. 꺼져 있는 플러그인의 기능은 확인되지 않으며, 이 연결을 고른 기능은 다른 연결을 고를 때까지 AI를 부르지 않음.`;
  const stops = affected
    .filter(({ after }) => !after.ok)
    .map(({ feature }) => featureName(feature));
  const moves = affected.flatMap(({ feature, after }) =>
    after.ok ? [`${featureName(feature)} → ${after.connection.name}`] : [],
  );
  return [
    question,
    stops.length ? `다른 연결을 고를 때까지 AI를 부르지 않게 되는 기능: ${stops.join(', ')}.` : '',
    moves.length ? `자동 선택이라 다른 연결로 넘어가 계속 보내는 기능: ${moves.join(', ')}.` : '',
    '꺼져 있는 플러그인의 기능은 확인되지 않음.',
  ]
    .filter(Boolean)
    .join('\n');
}

const tokens = (count: number): string =>
  count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
const usd = (amount: number): string =>
  `$${Math.abs(amount) < 0.01 ? amount.toFixed(5) : amount.toFixed(4)}`;

/** A row's counts in a line: reported tokens, estimated ones apart, the answers without a count, and the cost as far as providers reported it. */
export function usageLine(row: UsageRow): string {
  const reported = row.answers - row.estimatedAnswers - row.unknownAnswers;
  const unpriced = row.answers - row.pricedAnswers;
  return [
    `응답 ${row.answers}회`,
    reported ? `보고된 토큰: 입력 ${tokens(row.inTok)} · 출력 ${tokens(row.outTok)}` : '',
    row.estimatedAnswers
      ? `추정 토큰 (응답 ${row.estimatedAnswers}회, 제공자가 알려주지 않음): 입력 약 ${tokens(row.estimatedInTok)} · 출력 약 ${tokens(row.estimatedOutTok)}`
      : '',
    row.unknownAnswers ? `토큰 수 알 수 없음: 응답 ${row.unknownAnswers}회` : '',
    row.pricedAnswers ? `보고된 비용: ${usd(row.cost)} (응답 ${row.pricedAnswers}회)` : '',
    unpriced ? `비용 알 수 없음: 응답 ${unpriced}회` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
