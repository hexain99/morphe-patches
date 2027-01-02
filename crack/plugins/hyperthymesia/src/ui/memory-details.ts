// What an open memory shows of itself, on the memory page and in the composer's dialog.
import type { Cited } from '../store/facts.ts';
import type { Entry, RoomView } from '../store/view.ts';
import type { Detail } from '../../../lib/kit.tsx';
import { KINDS, PHASES, ROLE_NAMES, SPEECH_TITLE, EDITED } from './words.ts';

const ORIGINS: Record<string, string> = {
  player: '플레이어가 말함',
  scene: '장면에서 확인',
  inferred: '대화에서 추론',
};
const PREDICATES: Record<string, string> = {
  held_by: '가진 사람',
  located_in: '있는 곳',
  relationship: '관계',
  address: SPEECH_TITLE,
};
export const CUE_KINDS: Record<string, string> = {
  alias: '다른 이름',
  phrase: '표현',
  question: '질문',
  action: '행동',
  condition: '조건',
};

/**
 * What the room learned at `revision`, the phase of its promise, and the title of a node the room
 * knows. An authored rule is not learned, so it has neither.
 */
export function learnedOf(view: RoomView, revision: number) {
  const known = view.known.find((each) => each.revision === revision);
  const phase =
    known &&
    view.known.find(
      (each) =>
        each.predicate === 'phase' &&
        each.roles.some((role) => role.name === 'subject' && role.target === known.nodeId),
    );
  const titleOf = (nodeId: string) =>
    view.known.find((each) => each.nodeId === nodeId)?.title || '';
  return { known, phase, titleOf };
}

/** What one entry shows when it is open, from what the room's view holds: nothing it filtered out. */
export function detailsOf(entry: Entry, view: RoomView, cited: Cited | undefined): Array<Detail> {
  const { known, phase, titleOf } = learnedOf(view, entry.revision);
  const kind = KINDS[entry.kind] || entry.kind;
  if (!known) {
    return [
      { label: '종류', value: kind },
      { label: '출처', value: `규칙 모음 · ${entry.source}` },
      { label: '버전', value: `r${entry.revision}` },
    ];
  }
  const value =
    known.kind === 'state' && known.value
      ? `${PREDICATES[known.predicate] || known.predicate} = ${titleOf(known.value) || known.value}`
      : '';
  const details: Array<Detail> = [
    {
      label: '종류',
      value: [kind, phase ? PHASES[phase.value || ''] || phase.value : value]
        .filter(Boolean)
        .join(' · '),
    },
  ];
  const how = known.edited ? EDITED : ORIGINS[known.origin];
  if (how) {
    details.push({ label: '확인한 방법', value: how });
  }
  const roles = known.roles.flatMap((role) =>
    titleOf(role.target) ? [`${ROLE_NAMES[role.name] || role.name} · ${titleOf(role.target)}`] : [],
  );
  if (roles.length) {
    details.push({ label: '관련 인물·물건', value: roles });
  }
  for (const { pos, quote } of cited?.quotes || []) {
    details.push({ label: '근거', value: `메시지 ${pos}`, quote });
  }
  if (cited?.cues.length) {
    details.push({
      label: '찾는 말',
      value: cited.cues.map((cue) => `${cue.term} · ${CUE_KINDS[cue.kind] || cue.kind}`),
    });
  }
  const earlier = known.earlier ? ` · 이전 버전 ${known.earlier}개` : '';
  details.push({
    label: '버전',
    value: `r${known.revision}${earlier} · ${known.edited ? EDITED : `메시지 ${known.pos}에서 ${known.earlier ? '바뀜' : '배움'}`}`,
  });
  return details;
}
