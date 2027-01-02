// 스토리 위키에서 가져오기: the pages of the story's wiki, saved as rules of a collection.
import { wikiCollectionId } from '../../app.ts';
import type { StoryWiki } from '../../../../lib/story-wiki.ts';
import { wikiRules } from '../../wiki-rules.ts';
import type { PageRules } from '../../wiki-rules.ts';
import { crack } from '../../../../lib/crack.ts';
import { Note, Section } from '../../../../lib/kit.tsx';
import { Fragment, h, useEffect, useState } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { errorMessage, toggled } from '../../../../lib/util.ts';
import { WIKI_TITLE } from '../words.ts';
import { loadCollection } from './collection.tsx';
import { fail, Page } from './page.tsx';
import type { RoomParams } from './page.tsx';

const WIKI_NOTE =
  '고른 문서의 글을 제목별로 나눠 규칙으로 저장합니다. 긴 글은 여러 규칙으로 나뉘고, 스포일러로 가린 글과 그림은 빠집니다.';

/** What reading the wiki came to. */
type WikiRead =
  | { state: 'reading'; pages: number }
  | { state: 'none' }
  | { state: 'failed'; error: string }
  | {
      state: 'read';
      story: StoryWiki['story'];
      /** The name of the collection the rules go in. */
      into: string;
      pages: Array<PageRules>;
      unread: number;
    };

/** The pages of the wiki of the chat's story, each with a switch, and importing the ones switched on. */
function Wiki(props: RoomParams & { back: () => void }) {
  const { app, chatId } = props;
  const { Button, Switch } = crack();
  const [read, setRead] = useState<WikiRead>({ state: 'reading', pages: 0 });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let shown = true;
    const load = async (): Promise<WikiRead> => {
      const wiki = await app.wiki?.read(
        chatId,
        (pages) => shown && setRead({ state: 'reading', pages }),
        () => !shown,
      );
      if (!wiki) {
        return { state: 'none' };
      }
      const { story, unread } = wiki;
      const now = await loadCollection(app, wikiCollectionId(story.id));
      // A rule the collection already has stays as it is, so what the player changed in it is kept.
      const held = new Set(now?.rules.map((rule) => rule.title));
      const pages = wikiRules(wiki.pages)
        .filter((page) => page.rules.length)
        .map((page) => ({ ...page, rules: page.rules.filter((rule) => !held.has(rule.title)) }));
      return { state: 'read', story, into: now?.collection.title ?? story.name, pages, unread };
    };
    load().then(
      (loaded) => shown && setRead(loaded),
      (error: unknown) => shown && setRead({ state: 'failed', error: errorMessage(error) }),
    );
    return () => {
      shown = false;
    };
  }, []);
  if (read.state !== 'read') {
    return (
      <Section>
        {read.state === 'reading' ? (
          <Note text={`위키를 읽는 중입니다. 문서 ${read.pages}개를 읽었습니다.`} />
        ) : read.state === 'none' ? (
          <Note text="이 스토리에는 위키가 없습니다." />
        ) : (
          <Note text={`위키를 읽지 못했습니다: ${read.error}`} tone="error" />
        )}
      </Section>
    );
  }
  const open = read.pages.filter((page) => page.rules.length);
  const all = open.length > 0 && open.every((page) => picked.has(page.id));
  const rules = open.flatMap((page) => (picked.has(page.id) ? page.rules : []));
  return (
    <Fragment>
      <Section>
        <Note
          text={`${WIKI_NOTE} 규칙은 ‘${read.into}’ 모음에 들어가고, 이 채팅에서 바로 켜집니다.`}
        />
        {read.unread ? (
          <Note text={`문서 ${read.unread}개는 읽지 못해 목록에 없습니다.`} tone="error" />
        ) : null}
        <Button
          size="default"
          fullWidth
          label={rules.length ? `규칙 ${rules.length}개 가져오기` : '가져올 문서를 고르세요'}
          disabled={!rules.length}
          loading={saving}
          onPress={() => {
            setSaving(true);
            app.importWiki(chatId, read.story, rules).then(props.back, (error: unknown) => {
              setSaving(false);
              fail(error);
            });
          }}
        />
      </Section>
      <Section title="문서">
        {read.pages.length ? null : <Note text="위키에 가져올 글이 없습니다." />}
        {open.length > 1 ? (
          <Switch
            label="모두 고르기"
            value={all}
            onValueChange={(on) => setPicked(new Set(on ? open.map((page) => page.id) : []))}
          />
        ) : null}
        {read.pages.map((page) => (
          <Switch
            key={page.id}
            label={page.title}
            description={
              page.rules.length ? `규칙 ${page.rules.length}개` : '이미 모두 가져왔습니다.'
            }
            disabled={!page.rules.length}
            value={picked.has(page.id)}
            onValueChange={() => setPicked(toggled(picked, page.id))}
          />
        ))}
      </Section>
    </Fragment>
  );
}

export const wikiScreen = defineScreen<RoomParams>('hyperthymesia/wiki', (props) => (
  <Page
    {...props}
    title={WIKI_TITLE}
    content={() => <Wiki {...props.route.params} back={() => props.navigation.goBack()} />}
  />
));
