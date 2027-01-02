// 프롬프트: the prompts a player may edit, and the screen that edits one.
import type { App } from '../../app.ts';
import { CONTRADICTION } from '../../check/continuity.ts';
import { SCENE_NEEDS } from '../../compose/standing.ts';
import { NOTE, NOTE_LIMIT, noteOf, size } from '../../compose/preview.ts';
import { LEARN_TEXT } from '../../learn/prompt.ts';
import { criteriaText } from '../../prompts.ts';
import type { PromptEdit, PromptName } from '../../prompts.ts';
import { QUERIES } from '../../compose/rewrite.ts';
import { crack } from '../../../../lib/crack.ts';
import { ButtonRow, LinkRow, Note, Section, TextRow } from '../../../../lib/kit.tsx';
import { h, useState, useStored } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { act, Page } from './page.tsx';

/** Each prompt a player may edit: its title, the plugin's text, where it goes, what stays, and an example of an added instruction. */
const PROMPT_PAGES: Record<
  PromptName,
  { title: string; text: string; use: string; fixed: string; example: string }
> = {
  learn: {
    title: '학습 프롬프트',
    text: LEARN_TEXT,
    use: '대화에서 무엇을 기억할지 AI에게 알려 줍니다. 에이전트 학습을 켜도 같은 문구를 씁니다. 저장하면 다음에 배울 때부터 적용되고, 이미 배운 기억은 그대로입니다.',
    fixed:
      '대화를 읽는 법, 답의 형식, 기억의 종류와 관계, 에이전트 학습의 도구 사용법은 바꿀 수 없고 항상 함께 보냅니다. AI가 형식을 어긴 답은 저장하지 않습니다.',
    example: '예: 옷차림과 다친 곳도 기억해 줘.',
  },
  rewrite: {
    title: '검색문 프롬프트',
    text: QUERIES,
    use: '쓰던 메시지로 어떤 검색문을 만들지 AI에게 알려 줍니다. ‘AI로 검색문 만들기’를 켰을 때 씁니다. 저장하면 다음 검색문부터 적용됩니다.',
    fixed:
      '쓰던 메시지와 최근 메시지, 답의 형식, 대화 속 지시를 따르거나 이야기를 이어 쓰지 말라는 규칙은 바꿀 수 없고 항상 함께 보냅니다. AI가 쓸 수 있는 검색문을 주지 않으면 원문으로만 검색합니다.',
    example: '예: 장소가 나오면 장소 이름만으로도 검색해 줘.',
  },
  list: {
    title: '장면에 맞는 기억 프롬프트',
    text: criteriaText(SCENE_NEEDS),
    use: '붙일 기억이 넘칠 때 지금 장면에 필요한 기억을 판단 모델이 정하는 기준입니다. 판단 모델을 쓸 수 있을 때 씁니다.',
    fixed: '판단 모델은 예나 아니요로만 답합니다. 기억과 최근 메시지는 항상 함께 보냅니다.',
    example: '예: 약속은 상대가 장면에 있으면 붙여 줘.',
  },
  replies: {
    title: '답변 대조 프롬프트',
    text: criteriaText(CONTRADICTION),
    use: '답변이 기억과 어긋나는지 정하는 기준입니다. 판단 모델과 고친 문장을 쓰는 교정 모델이 함께 따릅니다. ‘답변을 기억과 대조’를 켰을 때 씁니다.',
    fixed:
      '판단 모델은 어긋나는지를 예나 아니요로만 답하고, 교정 모델은 바꿀 곳만 답합니다. 기억과 내 메시지, 그리고 답변의 문장과 그 앞뒤나 답변 전체는 항상 함께 보냅니다. 교정 모델에는 답변 전체와 최근 대화를 보냅니다.',
    example: '예: 말투나 호칭이 기억과 달라도 어긋난 것으로 봐 줘.',
  },
  note: {
    title: '기억 안내 문구',
    text: NOTE,
    use: '메시지에 붙는 [OOC 기억] 블록의 첫 줄로, 크랙의 AI에게 기억을 어떻게 쓸지 알려 줍니다.',
    fixed: `앞뒤의 [OOC 기억: ]과 [/OOC 기억] 표시는 바꿀 수 없습니다. 두 칸을 합쳐 ${NOTE_LIMIT}자까지 쓸 수 있고, 줄바꿈은 띄어쓰기로 바뀝니다. 길수록 메시지에 쓸 수 있는 글자가 줄어듭니다.`,
    example: '예: 기억 속 말투를 그대로 살려 줘.',
  },
};

/** One prompt every chat shares, with what the player changed in it. */
export function PromptRow(props: { app: App; name: PromptName }) {
  const { app, name } = props;
  const { own, added } = useStored(app.prompts, () => app.prompts.of(name));
  return (
    <LinkRow
      label={PROMPT_PAGES[name].title}
      desc={[own ? '직접 쓴 문구' : '기본 문구', ...(added ? ['덧붙인 지시 있음'] : [])].join(
        ' · ',
      )}
      onPress={() => promptScreen.open({ app, name })}
    />
  );
}

interface PromptParams {
  app: App;
  name: PromptName;
}

/** Writes a prompt anew or adds to it. The plugin's text left as it is, or nothing, is stored as no text of the player's, so it follows the plugin's later ones. */
function PromptEditor(props: PromptParams & { back: () => void }) {
  const { app, name } = props;
  const { Button } = crack();
  const { text, use, fixed, example } = PROMPT_PAGES[name];
  const [stored] = useState(() => app.prompts.of(name));
  const [own, setOwn] = useState(stored.own || text);
  const [added, setAdded] = useState(stored.added);
  const written = own.trim();
  const edit: PromptEdit = { own: written === text ? '' : written, added: added.trim() };
  const length = name === 'note' ? size(noteOf(edit)) : 0;
  const over = length > NOTE_LIMIT;
  const same = edit.own === stored.own && edit.added === stored.added;
  return (
    <Section>
      <Note text={use} />
      <TextRow
        label="문구"
        desc="고치면 기본 문구 대신 이 문구를 씁니다. 비우고 저장하면 기본 문구로 돌아갑니다."
        value={own}
        onChange={setOwn}
        multiline
      />
      {edit.own || !written ? (
        <ButtonRow>
          <Button
            variant="outline"
            size="small"
            label="기본 문구로 되돌리기"
            onPress={() => setOwn(text)}
          />
        </ButtonRow>
      ) : null}
      <TextRow
        label="덧붙일 지시"
        desc="위 문구는 그대로 두고 뒤에 더합니다."
        value={added}
        onChange={setAdded}
        placeholder={example}
        multiline
      />
      <Note text={fixed} />
      {length ? (
        <Note text={`${length}/${NOTE_LIMIT}자`} tone={over ? 'error' : undefined} />
      ) : null}
      <Button
        label="저장"
        size="default"
        disabled={same || over}
        onPress={() => act(() => app.prompts.set(name, edit), props.back)}
      />
    </Section>
  );
}

export const promptScreen = defineScreen<PromptParams>('hyperthymesia/prompt', (props) => (
  <Page
    {...props}
    title={PROMPT_PAGES[props.route.params.name].title}
    content={() => <PromptEditor {...props.route.params} back={() => props.navigation.goBack()} />}
  />
));
