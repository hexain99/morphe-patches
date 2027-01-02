// What the plugin's screens call things: the kinds of memories and the links between them, and the
// titles and labels that more than one screen shows.
import type { Feature, FeatureWords } from '../room/destinations.ts';

export const KINDS: Record<string, string> = {
  entity: '인물·사물',
  scene: '장면',
  rule: '규칙',
  state: '상태',
  promise: '약속',
  report: '전해 들은 일',
};

/** The phases of a promise. */
export const PHASES: Record<string, string> = {
  open: '아직 지키지 않음',
  due: '지킬 때가 됨',
  fulfilled: '지킴',
  abandoned: '그만둠',
};

/** Who put a memory on the standing list. */
export const LISTED_BY: Record<string, string> = { player: '직접 붙임', on: 'AI가 붙임' };

export const ROLE_NAMES: Record<string, string> = {
  actor: '한 사람',
  recipient: '받는 사람',
  item: '물건',
  location: '장소',
  witness: '본 사람',
  condition: '조건',
  speaker: '말한 사람',
  about: '내용',
  subject: '대상',
  holder: '가진 사람',
  place: '있는 곳',
  qualifier: '상대',
  reason: '계기',
};

export const UI_TITLE = 'Hyperthymesia';
/** The title of the screen every chat shares, and of the row in Crack's settings that opens it. */
export const SHARED_TITLE = 'Hyperthymesia 설정';
export const LEARN_TITLE = '배우기';
const LEARN_LABEL = '대화에서 배우기';
export const CONNECTION_LABEL = 'AI 연결';
export const NO_AI = 'AI 플러그인이 없는 앱이라 대화에서 배우지 못합니다.';
export const NOT_LEARNING = '대화에서 배우지 못합니다.';
export const LEARN_NOW_LABEL = '지금 배우기';
export const REVIEW_TITLE = '기존 기억 다시 살펴보기';
export const SAME_AS_LEARNING = 'AI 학습 연결과 같음';
const ORDER_LABEL = '필요한 기억 고르기';
export const REPLY_CHECK_LABEL = '답변을 기억과 대조';
export const ASK_TITLE = '기억에 대해 묻기';
export const COLLECTIONS_TITLE = '규칙 모음';
export const MEMORY_TITLE = '이 채팅의 기억';
export const STANDING_TITLE = '늘 붙는 기억';
export const SPEECH_TITLE = '호칭·말투';
export const PIN_ACTION = '늘 붙이기';
export const UNLIST_ACTION = '목록에서 빼기';
export const SEMANTIC_TITLE = '의미 검색';
export const ADVANCED_TITLE = '고급 설정';
export const WIKI_TITLE = '스토리 위키에서 가져오기';
export const RESET_TITLE = '이 채팅의 기억 초기화';
export const RESET_EFFECT =
  '이 채팅이 배운 기억과 직접 고친 기억, 변경 기록을 모두 지웁니다. 되돌릴 수 없습니다. 채팅 설정과 사용 중인 규칙 모음, 분기한 채팅을 포함한 다른 채팅의 기억은 그대로입니다.';
export const STORED_TITLE = '저장된 기억';
export const CHANGED_NOTE = '이 기억은 이미 바뀌었습니다. 목록에서 다시 열어 주세요.';
export const EDITED = '직접 고침';

/** When something happened, for the player, in the device's time zone. */
export function whenOf(at: number): string {
  const date = new Date(at);
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}년 `;
  return `${year}${date.getMonth() + 1}월 ${date.getDate()}일 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export const SENT_LABELS: FeatureWords['data'] = {
  turns: '끝난 대화 턴',
  drafts: '쓰던 메시지',
  memories: '기억',
  replies: '답변',
  questions: '기억에 대한 질문',
};
export const FEATURES: Record<Feature, string> = {
  learn: LEARN_LABEL,
  ask: ASK_TITLE,
  order: ORDER_LABEL,
  rewrite: 'AI로 검색문 만들기',
  replies: REPLY_CHECK_LABEL,
  correct: '기억에 맞게 고치기',
  checks: '판단 모델 확인',
  semantic: SEMANTIC_TITLE,
};
