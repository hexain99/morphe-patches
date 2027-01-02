// 기억 수정: correcting one learned memory.
import type { Amendment, Cited } from '../../store/facts.ts';
import { VALUE_ROLE } from '../../learn/contract.ts';
import type { RoomView } from '../../store/view.ts';
import { crack } from '../../../../lib/crack.ts';
import { Note, Section, SelectRow, TextRow } from '../../../../lib/kit.tsx';
import type { Option } from '../../../../lib/kit.tsx';
import { h, useState } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { PHASES, ROLE_NAMES, CHANGED_NOTE } from '../words.ts';
import { useLoaded, act, Page } from './page.tsx';
import type { RoomParams } from './page.tsx';
import { CUE_KINDS, learnedOf } from '../memory-details.ts';

interface MemoryEditParams extends RoomParams {
  revision: number;
}

const PHASE_OPTIONS = Object.entries(PHASES).map(([value, label]): Option => [label, value]);

/** A learned entry's text, cues, and the promise's phase or the state's holder or place, as the player corrects them. */
function MemoryEditor(
  props: MemoryEditParams & { view: RoomView; cited: Cited | undefined; back: () => void },
) {
  const { app, chatId, view } = props;
  const { Button, Pressable, Typo, View } = crack();
  const { known, phase, titleOf } = learnedOf(view, props.revision);
  const valueRole = known?.kind === 'state' ? VALUE_ROLE[known.predicate] : undefined;
  const [title, setTitle] = useState(known?.title || '');
  const [body, setBody] = useState(known?.body || '');
  const [phaseValue, setPhaseValue] = useState(phase?.value || '');
  const [value, setValue] = useState(known?.value || '');
  /** The text as the last choice of a holder or place left it, and the text it was made from. */
  const [renamed, setRenamed] = useState<{
    title: string;
    body: string;
    from: { value: string; title: string; body: string };
  } | null>(null);
  const [cues, setCues] = useState(props.cited?.cues || []);
  const [typed, setTyped] = useState('');
  if (!known) {
    return (
      <Section>
        <Note text={CHANGED_NOTE} />
      </Section>
    );
  }
  const people: Array<Option> = view.known
    .filter((each) => each.kind === 'entity')
    .map((each) => [each.title, each.nodeId]);
  const complete = !!title.trim() && !!body.trim();
  const addCue = () => {
    const term = typed.trim();
    if (term && !cues.some((cue) => cue.term === term)) {
      setCues([...cues, { kind: 'phrase', term }]);
    }
    setTyped('');
  };
  const changeValue = (next: string) => {
    // A second choice starts from the text before the first, unless the player wrote in it since.
    const from =
      renamed?.title === title && renamed.body === body ? renamed.from : { value, title, body };
    const [before, after] = [titleOf(from.value), titleOf(next)];
    const rename = (text: string) =>
      before && after && from.value !== next ? text.split(before).join(after) : text;
    const to = { title: rename(from.title), body: rename(from.body) };
    setTitle(to.title);
    setBody(to.body);
    setRenamed({ from, ...to });
    setValue(next);
  };
  const unnamed =
    valueRole && value !== known.value && titleOf(value) && !body.includes(titleOf(value));
  const save = () => {
    const roles = valueRole
      ? known.roles.map((role) => (role.name === valueRole ? { ...role, target: value } : role))
      : undefined;
    const changes: Array<Amendment> = [
      {
        from: known.revision,
        put: {
          title: title.trim(),
          body: body.trim(),
          value: valueRole ? value : undefined,
          roles,
          cues,
        },
      },
    ];
    if (phase && phaseValue !== phase.value) {
      changes.push({
        from: phase.revision,
        put: { title: `${title.trim()} · ${phaseValue}`, value: phaseValue },
      });
    }
    act(() => app.amend(chatId, changes, 'edit'), props.back);
  };
  return (
    <Section>
      <TextRow label="제목" value={title} onChange={setTitle} />
      <TextRow
        label="내용"
        desc="기억에 그대로 쓰일 한두 문장"
        value={body}
        onChange={setBody}
        multiline
      />
      {phase ? (
        <SelectRow
          label="약속 단계"
          desc="지킴이나 그만둠으로 바꾸면 더는 떠올리지 않습니다."
          value={phaseValue}
          options={PHASE_OPTIONS}
          onChange={setPhaseValue}
        />
      ) : null}
      {valueRole ? (
        <SelectRow
          label={ROLE_NAMES[valueRole] || valueRole}
          desc="이 채팅이 아는 인물 가운데서 고릅니다."
          value={value}
          options={people}
          onChange={changeValue}
        />
      ) : null}
      {valueRole && value !== known.value ? (
        <Note
          text={
            unnamed
              ? `내용에 “${titleOf(value)}”이(가) 없습니다. 메시지에는 내용이 그대로 붙으니, 내용을 고쳐 주세요.`
              : '내용과 제목의 이름도 함께 바꿨습니다. 메시지에는 내용이 그대로 붙으니, 문장을 확인해 주세요.'
          }
        />
      ) : null}
      <View gap={8}>
        <Typo size="sm" weight="medium">
          찾는 말
        </Typo>
        <Note text="입력창에서 이 말이 나오면 떠올립니다. 보내지는 않습니다." />
        {cues.length ? (
          <View row gap={4} style={{ flexWrap: 'wrap' }}>
            {cues.map((cue) => (
              <Pressable
                key={cue.term}
                row
                items="center"
                gap={4}
                border
                rounded={6}
                ph={6}
                accessibilityRole="button"
                accessibilityLabel={`${cue.term} 빼기`}
                onPress={() => setCues(cues.filter((each) => each !== cue))}
              >
                <Typo size="xs">{`${cue.term} · ${CUE_KINDS[cue.kind] || cue.kind}`}</Typo>
                <Typo size="xs" fontColor="mutedForeground">
                  ×
                </Typo>
              </Pressable>
            ))}
          </View>
        ) : null}
        <TextRow placeholder="새 찾는 말" value={typed} onChange={setTyped} />
        <Button
          variant="outline"
          size="small"
          label="찾는 말 추가"
          disabled={!typed.trim()}
          onPress={addCue}
        />
      </View>
      <Note text="근거와 관련 인물은 대화에서 배운 그대로 남습니다. 앞선 메시지를 고치거나 다시 생성해 대화가 되감기면, 그 뒤에 한 수정도 함께 되돌아갑니다." />
      <Button label="저장" size="default" disabled={!complete} onPress={save} />
    </Section>
  );
}

function MemoryEditPage(props: MemoryEditParams & { back: () => void }) {
  const [state] = useLoaded(async () => {
    const view = await props.app.view(props.chatId);
    return {
      view,
      cited: (await props.app.cited(props.chatId, [props.revision])).get(props.revision),
    };
  });
  if (!state) {
    return null;
  }
  return <MemoryEditor {...props} view={state.view} cited={state.cited} />;
}

export const memoryEditScreen = defineScreen<MemoryEditParams>(
  'hyperthymesia/memory-edit',
  (props) => (
    <Page
      {...props}
      title="기억 수정"
      content={() => (
        <MemoryEditPage {...props.route.params} back={() => props.navigation.goBack()} />
      )}
    />
  ),
);
