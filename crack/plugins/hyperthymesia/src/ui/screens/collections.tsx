// 규칙 모음: the collections this device has, and which of them a chat uses.
import { crack } from '../../../../lib/crack.ts';
import { LinkRow, Note, Section } from '../../../../lib/kit.tsx';
import { Fragment, h } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { COLLECTIONS_TITLE, WIKI_TITLE } from '../words.ts';
import { wikiScreen } from './wiki.tsx';
import { collectionScreen } from './collection.tsx';
import { useLoaded, fail, act, Page } from './page.tsx';
import type { SharedParams } from './page.tsx';

/** A collection the room can switch on, whose name opens its rules. */
function CollectionSwitch(props: {
  title: string;
  desc: string;
  on: boolean;
  onOpen: () => void;
  onToggle: (on: boolean) => void;
}) {
  const { Pressable, Switch, Typo, View } = crack();
  return (
    <View row items="center" gap={12}>
      <Pressable
        flex
        gap={4}
        pv={4}
        pressedEffect
        accessibilityRole="button"
        accessibilityLabel={`${props.title} 규칙 고치기`}
        onPress={props.onOpen}
      >
        <Typo size="sm" weight="medium">
          {props.title}
        </Typo>
        <Note text={props.desc} />
      </Pressable>
      <Switch accessibilityLabel={props.title} value={props.on} onValueChange={props.onToggle} />
    </View>
  );
}

/** The collections this device has. Each opens to its rules, and new ones are made here. From a chat, each also has the chat's switch. */
function Collections(props: SharedParams & { wiki: boolean }) {
  const { app, chatId, wiki } = props;
  const { Button } = crack();
  const [collections, reload] = useLoaded(async () => {
    await app.ready;
    const pins = chatId === undefined ? null : await app.graph.pins(chatId);
    const listed = [];
    for (const collection of await app.graph.collections()) {
      listed.push({
        collection,
        rules: (await app.graph.rules(collection.head)).length,
        on: pins?.has(collection.id) === true,
      });
    }
    return listed;
  });
  const open = (collectionId: string) => collectionScreen.open({ app, collectionId });
  return (
    <Fragment>
      <Section>
        <Note
          text={
            chatId === undefined
              ? '모음을 고치면 그 모음을 켠 모든 채팅에 적용됩니다.'
              : '켜면 이 채팅에서 씁니다. 이름을 누르면 규칙을 고칩니다. 고친 규칙은 그 모음을 켠 모든 채팅에 적용됩니다.'
          }
        />
        {collections && !collections.length ? <Note text="아직 규칙 모음이 없습니다." /> : null}
        {collections?.map(({ collection, rules, on }) =>
          chatId === undefined ? (
            <LinkRow
              key={collection.id}
              label={collection.title}
              desc={`규칙 ${rules}개`}
              onPress={() => open(collection.id)}
            />
          ) : (
            <CollectionSwitch
              key={collection.id}
              title={collection.title}
              desc={`규칙 ${rules}개`}
              on={on}
              onOpen={() => open(collection.id)}
              onToggle={(value) =>
                act(() => app.pin(chatId, collection.id, value ? collection.head : null), reload)
              }
            />
          ),
        )}
        <Button
          variant="outline"
          size="default"
          fullWidth
          label="규칙 모음 만들기"
          onPress={() => {
            const taken = new Set(collections?.map(({ collection }) => collection.title));
            let number = taken.size + 1;
            while (taken.has(`규칙 모음 ${number}`)) {
              number++;
            }
            app.ready
              .then(() => app.graph.createCollection(`규칙 모음 ${number}`))
              .then((created) => open(created.id), fail);
          }}
        />
      </Section>
      {wiki && chatId !== undefined ? (
        <Section>
          <LinkRow
            label={WIKI_TITLE}
            desc="이 스토리의 위키 문서를 골라 규칙으로 저장합니다."
            onPress={() => wikiScreen.open({ app, chatId })}
          />
        </Section>
      ) : null}
    </Fragment>
  );
}

/** The collections, read again on each visit, with whether the chat's story has a wiki, asked once. */
function CollectionsPage(props: SharedParams & { visits: number }) {
  const { app, chatId, visits } = props;
  const [wiki] = useLoaded(async () => chatId !== undefined && (await app.hasWiki(chatId)));
  return <Collections key={visits} app={app} chatId={chatId} wiki={wiki === true} />;
}

export const collectionsScreen = defineScreen<SharedParams>(
  'hyperthymesia/collections',
  (props) => (
    <Page
      {...props}
      title={COLLECTIONS_TITLE}
      content={(visits) => <CollectionsPage visits={visits} {...props.route.params} />}
    />
  ),
);
