// The plugin's own screens: choosing the stories a profile is linked to, and the file to keep what the
// plugin stores in.
import { crack, crackIcon, showToast } from '../../lib/crack.ts';
import { ButtonRow, ItemRow, Note, Section } from '../../lib/kit.tsx';
import { Fragment, h, native, useEffect, useState, useSyncExternalStore } from '../../lib/react.ts';
import { defineScreen, ScreenPage } from '../../lib/screen.tsx';
import type { Node } from '../../lib/react.ts';
import type { Navigation } from '../../lib/screen.tsx';
import { registerSettingRow } from '../../lib/setting-list.ts';
import type { UserFiles } from '../../lib/user-files.ts';
import { errorMessage, fileStamp } from '../../lib/util.ts';
import type { Api } from './api.ts';
import { countTags, isLinked, readFile, withoutStory, withStory } from './details.ts';
import type { DetailsStore, ProfileDetails, StoryLink } from './details.ts';

const TITLE = '프로필 태그·메모';
const SEARCH_DELAY_MS = 300;

const BookIcon = crackIcon('bookStroke');

/** A story's cover and name, with `children` at the end of the row. */
export function StoryRow(props: { story: StoryLink; children?: Node }) {
  const { Image } = native();
  const { ThemedIcon, Typo, View } = crack();
  const { name, image } = props.story;
  return (
    <View row items="center" gap={12}>
      <View
        width={36}
        height={48}
        rounded={6}
        bg="secondary"
        items="center"
        justify="center"
        style={{ overflow: 'hidden' }}
      >
        {image ? (
          <Image source={{ uri: image }} style={{ width: 36, height: 48 }} />
        ) : (
          <ThemedIcon icon={BookIcon} color="lineGray4" size={16} />
        )}
      </View>
      <Typo size="sm" weight="medium" flex={1} numberOfLines={1}>
        {name}
      </Typo>
      {props.children}
    </View>
  );
}

interface StoriesParams {
  details: ProfileDetails;
  /** The story whose page or chat the profile's form was opened from. */
  storyId: string | undefined;
}

export interface ScreensDeps {
  api: Api;
  details: DetailsStore;
  files: UserFiles;
}

/** What a list of stories shows: null while it loads, or why it could not. */
type Loaded = ReadonlyArray<StoryLink> | null | { failed: string };

export function installScreens({ api, details, files }: ScreensDeps): {
  openStories: (params: StoriesParams) => void;
  remove: () => void;
} {
  function StoryList(props: { title: string; stories: Loaded; of: ProfileDetails }) {
    const { CheckboxButton, Pressable, Typo, View } = crack();
    const own = useSyncExternalStore(props.of.subscribe, props.of.get);
    const { stories } = props;
    return (
      <View gap={16} ph={20} pt={16}>
        <Typo weight="semibold" leading="none" accessibilityRole="header">
          {props.title}
        </Typo>
        {stories === null ? <Note text="불러오는 중…" /> : null}
        {stories && 'failed' in stories ? <Note text={stories.failed} tone="error" /> : null}
        {Array.isArray(stories) && !stories.length ? <Note text="스토리가 없어요" /> : null}
        {stories && !('failed' in stories)
          ? stories.map((story) => {
              const checked = isLinked(own, story.id);
              return (
                <Pressable
                  key={story.id}
                  pressedEffect
                  accessibilityRole="checkbox"
                  accessibilityLabel={story.name}
                  accessibilityState={{ checked }}
                  onPress={() =>
                    props.of.change((current) =>
                      checked ? withoutStory(current, story.id) : withStory(current, story),
                    )
                  }
                >
                  <StoryRow story={story}>
                    {CheckboxButton ? <CheckboxButton checked={checked} /> : null}
                  </StoryRow>
                </Pressable>
              );
            })
          : null}
      </View>
    );
  }

  /** A hook: the stories `load` answers, loaded again when `key` changes. */
  function useStories(load: () => Promise<ReadonlyArray<StoryLink>>, key: string): Loaded {
    const [loaded, setLoaded] = useState<{ key: string; stories: Loaded } | null>(null);
    useEffect(() => {
      let current = true;
      const show = (stories: Loaded) => {
        if (current) {
          setLoaded({ key, stories });
        }
      };
      load().then(show, (error: unknown) =>
        show({ failed: `스토리를 불러오지 못했어요: ${errorMessage(error)}` }),
      );
      return () => {
        current = false;
      };
    }, [key]);
    return loaded?.key === key ? loaded.stories : null;
  }

  function FoundStories(props: { query: string; of: ProfileDetails }) {
    const stories = useStories(() => api.searchStories(props.query), props.query);
    return <StoryList title="검색 결과" stories={stories} of={props.of} />;
  }

  function KnownStories({ details: of, storyId }: StoriesParams) {
    const recent = useStories(() => api.recentStories(), '');
    const here = useStories(
      async () => (storyId === undefined ? [] : [await api.story(storyId)]),
      storyId ?? '',
    );
    return (
      <Fragment>
        {storyId === undefined ? null : (
          <StoryList title="지금 보는 스토리" stories={here} of={of} />
        )}
        <StoryList
          title="최근 대화한 스토리"
          stories={
            recent && !('failed' in recent) ? recent.filter(({ id }) => id !== storyId) : recent
          }
          of={of}
        />
      </Fragment>
    );
  }

  const storiesScreen = defineScreen<StoriesParams>(
    'profile-editor/stories',
    ({ navigation, route: { params } }) => {
      const { InputBar, View } = crack();
      const [typed, setTyped] = useState('');
      const [query, setQuery] = useState('');
      useEffect(() => {
        const timer = setTimeout(() => setQuery(typed.trim()), typed ? SEARCH_DELAY_MS : 0);
        return () => clearTimeout(timer);
      }, [typed]);
      const placeholder = '스토리 제목으로 검색';
      return (
        <ScreenPage
          title="스토리 연결"
          navigation={navigation}
          banner={
            <View ph={20} pt={16}>
              <InputBar
                value={typed}
                placeholder={placeholder}
                accessibilityLabel={placeholder}
                returnKeyType="search"
                onChangeText={setTyped}
              />
            </View>
          }
        >
          {query ? (
            <FoundStories query={query} of={params.details} />
          ) : (
            <KnownStories {...params} />
          )}
        </ScreenPage>
      );
    },
  );

  async function exportFile() {
    const body = await details.exportFile();
    const name = `crack-profiles-${fileStamp(new Date())}.json`;
    const place = await files.saveText(name, body, 'application/json');
    showToast(`다운로드 폴더에 저장했어요 — ${place}`, 'ok');
  }

  async function importFile() {
    const file = await files.openText();
    if (!file) {
      return;
    }
    const profiles = Object.entries(readFile(file.text));
    const ids = new Set(await api.profileIds());
    const known = profiles.filter(([id]) => ids.has(id));
    if (!known.length) {
      throw new Error('파일에 이 계정의 프로필이 없어요');
    }
    const unknown = profiles.length - known.length;
    const pressed = await crack().showDialog({
      title: `프로필 ${profiles.length}개의 정보를 가져올까요?`,
      description: [
        unknown
          ? `${known.length}개는 이 계정의 프로필과 맞고, ${unknown}개는 없는 프로필이라 건너뛰어요. `
          : '',
        '맞는 프로필의 태그, 메모, 연결은 파일 내용으로 바뀌어요.',
      ].join(''),
      primaryLabel: '가져오기',
      secondaryLabel: '취소',
    });
    if (pressed === 'primary') {
      details.set(Object.fromEntries(known));
      showToast(`프로필 ${known.length}개의 정보를 가져왔어요`, 'ok');
    }
  }

  function FileScreen({ navigation }: { navigation: Navigation }) {
    const { Button } = crack();
    const all = Object.values(useSyncExternalStore(details.subscribe, details.all));
    const [busy, setBusy] = useState(false);
    const stories = new Set(all.flatMap((each) => each.stories.map(({ id }) => id)));
    const run = async (work: () => Promise<void>, failed: string) => {
      setBusy(true);
      try {
        await work();
      } catch (error) {
        showToast(`${failed} — ${errorMessage(error)}`, 'error');
      }
      setBusy(false);
    };
    return (
      <ScreenPage title={TITLE} navigation={navigation}>
        <Section title="저장된 정보">
          <ItemRow
            label={`프로필 ${all.length}개`}
            desc={`태그 ${countTags(all).length}개 · 연결한 스토리 ${stories.size}개. 이 기기에만 있어요.`}
          />
        </Section>
        <Section title="내보내기·가져오기">
          <Note text="태그, 메모, 연결한 스토리를 JSON 파일로 저장해요. 프로필의 이름, 정보, 사진은 크랙 계정에 있어서 파일로 복원하지 않아요." />
          <ButtonRow>
            <Button
              label="파일로 내보내기"
              variant="outline"
              size="default"
              disabled={busy || !all.length}
              onPress={() => void run(exportFile, '내보내지 못했어요')}
            />
            <Button
              label="파일에서 가져오기"
              variant="outline"
              size="default"
              disabled={busy}
              onPress={() => void run(importFile, '가져오지 못했어요')}
            />
          </ButtonRow>
        </Section>
      </ScreenPage>
    );
  }

  const fileScreen = defineScreen('profile-editor/file', FileScreen);
  const undos = [
    storiesScreen.register(),
    fileScreen.register(),
    registerSettingRow(TITLE, () => fileScreen.open()),
  ];
  return {
    openStories: (params) => storiesScreen.open(params),
    remove: () => undos.forEach((undo) => undo()),
  };
}
