// What the steps of a room's changelog are called, in its history and between the chat's messages.
import type { EntryChange, LogItem } from '../store/changelog.ts';
import {
  LEARN_NOW_LABEL,
  REVIEW_TITLE,
  COLLECTIONS_TITLE,
  STANDING_TITLE,
  PIN_ACTION,
  UNLIST_ACTION,
  EDITED,
} from './words.ts';

const CAUSES: Record<LogItem['cause'], string> = {
  learn: '자동 학습',
  learn_now: LEARN_NOW_LABEL,
  review: REVIEW_TITLE,
  edit: EDITED,
  delete: '삭제',
  restore: '되돌리기',
  pin: COLLECTIONS_TITLE,
  rewind: '대화 되감기',
  forget: '지운 메시지 반영',
  reset: '기억 초기화',
};
export const CHANGES: Record<EntryChange['change'], string> = {
  added: '추가',
  changed: '바뀜',
  removed: '빠짐',
};

/** The one thing a step changed, if it was one: an entry, or without any its place on the standing list. */
export const onlyChangeOf = ({ changes, list }: LogItem): EntryChange | undefined => {
  const told = changes.length ? changes : list;
  return told.length === 1 ? told[0] : undefined;
};

/** What a step did, as its row's title: what caused it and what it touched. */
export function headlineOf(item: LogItem): string {
  const cause = CAUSES[item.cause];
  if (item.rewound) {
    return `${cause} · 메시지 ${item.rewound.from}부터`;
  }
  if (item.messages) {
    return `${cause} · 메시지 ${item.messages.from}~${item.messages.through}`;
  }
  if (item.collections?.length) {
    const what = item.collections.map(
      ({ title, was, release }) =>
        `${title} ${release === null ? '끔' : was === null ? '켬' : '새 버전'}`,
    );
    return `${cause} · ${what.join(', ')}`;
  }
  const only = onlyChangeOf(item);
  const what =
    only && !item.changes.length && item.cause === 'edit'
      ? only.change === 'added'
        ? PIN_ACTION
        : UNLIST_ACTION
      : cause;
  return only ? `${what} · ${only.entry.title}` : cause;
}

/** How many entries a step added, changed, and removed, and put on the standing list or took off it. */
export function countsOf(item: LogItem): string {
  if (item.cause === 'reset') {
    return '이전 기억을 모두 지움';
  }
  const counted = (changes: ReadonlyArray<EntryChange>) =>
    (['added', 'changed', 'removed'] as const)
      .flatMap((change) => {
        const count = changes.filter((each) => each.change === change).length;
        return count ? [`${CHANGES[change]} ${count}`] : [];
      })
      .join(' · ');
  const list = counted(item.list);
  return (
    [counted(item.changes), list && `${STANDING_TITLE} ${list}`].filter(Boolean).join(' · ') ||
    '바뀐 기억 없음'
  );
}
