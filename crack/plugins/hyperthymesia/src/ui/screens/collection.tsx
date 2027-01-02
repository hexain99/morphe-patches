// The screens of one collection: its rules, and writing one of them.
import type { App } from '../../app.ts';
import type { Collection, Rule } from '../../store/graph.ts';
import { crack } from '../../../../lib/crack.ts';
import { ButtonRow, LinkRow, Note, Section, TextRow } from '../../../../lib/kit.tsx';
import { Fragment, h, useState } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { COLLECTIONS_TITLE } from '../words.ts';
import { useLoaded, fail, act, Page, DestructiveButton } from './page.tsx';

const DELETE_COLLECTION_TITLE = '규칙 모음 삭제';

interface CollectionParams {
  app: App;
  collectionId: string;
}

/** The collection as it is now, with the rules of its newest release. */
export async function loadCollection(
  app: App,
  collectionId: string,
): Promise<{ collection: Collection; rules: Array<Rule> } | null> {
  await app.ready;
  const collection = (await app.graph.collections()).find((each) => each.id === collectionId);
  return collection ? { collection, rules: await app.graph.rules(collection.head) } : null;
}

function CollectionRules(props: CollectionParams & { back: () => void }) {
  const { app, collectionId } = props;
  const { Button } = crack();
  const [state] = useLoaded(() => loadCollection(app, collectionId));
  if (!state) {
    return null;
  }
  const remove = async () => {
    const pressed = await crack().showDialog({
      title: DELETE_COLLECTION_TITLE,
      description: `이 모음과 규칙 ${state.rules.length}개를 지웁니다. 되돌릴 수 없습니다. 이 모음을 켜 둔 모든 채팅에서 규칙이 빠져 더는 떠올리지 않고, 모음을 켜고 끈 변경 기록도 사라집니다. 이미 보낸 메시지에 붙은 기억은 그대로 볼 수 있습니다.`,
      primaryLabel: '삭제',
      secondaryLabel: '취소',
      backdropDismiss: false,
    });
    if (pressed === 'primary') {
      act(() => app.deleteCollection(collectionId), props.back);
    }
  };
  return (
    <Fragment>
      <Section>
        <TextRow
          label="모음 이름"
          value={state.collection.title}
          onChange={(title) => {
            if (title.trim()) {
              app.graph.renameCollection(collectionId, title.trim()).catch(fail);
            }
          }}
        />
      </Section>
      <Section title="규칙">
        {state.rules.length ? null : <Note text="아직 규칙이 없습니다." />}
        {state.rules.map((rule) => (
          <LinkRow
            key={rule.nodeId}
            label={rule.title}
            desc={rule.body}
            onPress={() => ruleScreen.open({ app, collectionId, nodeId: rule.nodeId })}
          />
        ))}
        <Button
          variant="outline"
          size="default"
          fullWidth
          label="규칙 추가"
          onPress={() => ruleScreen.open({ app, collectionId })}
        />
      </Section>
      <Section>
        <DestructiveButton label={DELETE_COLLECTION_TITLE} onPress={remove} />
      </Section>
    </Fragment>
  );
}

export const collectionScreen = defineScreen<CollectionParams>(
  'hyperthymesia/collection',
  (props) => (
    <Page
      {...props}
      title={COLLECTIONS_TITLE}
      content={(visits) => (
        <CollectionRules
          key={visits}
          {...props.route.params}
          back={() => props.navigation.goBack()}
        />
      )}
    />
  ),
);

interface RuleParams extends CollectionParams {
  /** The rule to change. Without it the screen writes a new one. */
  nodeId?: string;
}

function RuleEditor(props: RuleParams & { collection: Collection; rule?: Rule; back: () => void }) {
  const { app, collection, rule } = props;
  const { Button } = crack();
  const [title, setTitle] = useState(rule?.title || '');
  const [body, setBody] = useState(rule?.body || '');
  const complete = !!title.trim() && !!body.trim();
  return (
    <Section>
      <TextRow label="제목" value={title} onChange={setTitle} placeholder="등대의 철문" />
      <TextRow
        label="내용"
        desc="기억에 그대로 쓰일 한두 문장"
        value={body}
        onChange={setBody}
        multiline
        placeholder="등대의 철문은 등대지기의 황동 열쇠로만 열린다."
      />
      <ButtonRow>
        <Button
          label="저장"
          size="default"
          disabled={!complete}
          onPress={() =>
            act(
              () =>
                app.edit(collection, rule?.nodeId, {
                  title: title.trim(),
                  body: body.trim(),
                }),
              props.back,
            )
          }
        />
        {rule ? (
          <Button
            variant="outline"
            size="default"
            label="삭제"
            onPress={() => act(() => app.edit(collection, rule.nodeId, null), props.back)}
          />
        ) : null}
      </ButtonRow>
    </Section>
  );
}

function RulePage(props: RuleParams & { back: () => void }) {
  const [state] = useLoaded(() => loadCollection(props.app, props.collectionId));
  if (!state) {
    return null;
  }
  const rule = state.rules.find((each) => each.nodeId === props.nodeId);
  if (props.nodeId && !rule) {
    return (
      <Section>
        <Note text="이 규칙은 모음에서 삭제되어 고칠 수 없습니다." />
      </Section>
    );
  }
  return <RuleEditor {...props} collection={state.collection} rule={rule} />;
}

export const ruleScreen = defineScreen<RuleParams>('hyperthymesia/rule', (props) => (
  <Page
    {...props}
    title={props.route.params.nodeId ? '규칙 수정' : '규칙 추가'}
    content={() => <RulePage {...props.route.params} back={() => props.navigation.goBack()} />}
  />
));
