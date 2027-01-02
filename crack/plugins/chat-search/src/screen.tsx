// The search screen: a search box in the header, how far the history is read, and the results.
import { eq, and } from 'drizzle-orm/sql';
import { crack, keyboardScreenLayout, showToast } from '../../lib/crack.ts';
import type { Orm } from '../../lib/database.ts';
import { Spinner } from '../../lib/kit.tsx';
import {
  Fragment,
  h,
  native,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from '../../lib/react.ts';
import { defineScreen } from '../../lib/screen.tsx';
import type { Navigation } from '../../lib/screen.tsx';
import { startedAt } from '../../lib/usage-history.ts';
import { errorMessage } from '../../lib/util.ts';
import { openResult } from './jump.tsx';
import { message } from './schema.ts';
import { partsOf, search, wordsOf } from './search.ts';
import type { Result } from './search.ts';
import { LONG_SYNC } from './store.ts';
import type { SearchStore, Snapshot } from './store.ts';

export const SEARCH_LABEL = '모든 채팅에서 검색';
/** How long the user has to stop typing before a search starts. */
const TYPING_MS = 300;
/** How many more results the end of the list asks for. */
const PAGE = 50;
/** After how many more chats read a search runs again, while the history is being read. */
const REFRESH_CHATS = 50;

interface Found {
  words: ReadonlyArray<string>;
  results: ReadonlyArray<Result>;
  limit: number;
}

function dateOf(id: string): string {
  const time = startedAt(id);
  if (time === undefined) {
    return '';
  }
  const date = new Date(time);
  const day = `${date.getMonth() + 1}월 ${date.getDate()}일`;
  return date.getFullYear() === new Date().getFullYear() ? day : `${date.getFullYear()}년 ${day}`;
}

/** What the screen says in place of results. */
function Notice(props: { title: string; text?: string }) {
  const { Typo, View } = crack();
  return (
    <View items="center" gap={8} ph={20} pv={48}>
      <Typo weight="semibold" fontColor="lineGray1" style={{ textAlign: 'center' }}>
        {props.title}
      </Typo>
      {props.text ? (
        <Typo size="sm" fontColor="mutedForeground" style={{ textAlign: 'center' }}>
          {props.text}
        </Typo>
      ) : null}
    </View>
  );
}

/** How far the history is read, while it is, or that it could not be. */
function SyncStatus(props: { sync: Snapshot; onRetry: () => void }) {
  const { Button, Divider, Progress, Typo, View } = crack();
  const { state, read, of } = props.sync;
  const isLong = state === 'reading' && of >= LONG_SYNC;
  if (state === 'idle' || (state === 'reading' && !of)) {
    return null;
  }
  return (
    <Fragment>
      {state === 'failed' ? (
        <View row items="center" gap={12} ph={20} pv={12}>
          <Typo size="xs" flex={1} fontColor="destructive">
            대화를 다 읽지 못했어요. 지금까지 읽은 대화에서만 찾아요.
          </Typo>
          <Button label="다시 시도" variant="outline" size="default" onPress={props.onRetry} />
        </View>
      ) : (
        <View gap={8} ph={20} pv={12}>
          <Typo size="xs" fontColor="mutedForeground">
            {isLong
              ? `채팅방 ${of}개 중 ${read}개를 읽었어요. 읽은 대화부터 찾을 수 있어요.`
              : '새 대화가 있는지 확인하고 있어요'}
          </Typo>
          {isLong ? <Progress value={(read / of) * 100} /> : null}
        </View>
      )}
      <Divider />
    </Fragment>
  );
}

function ResultRow(props: { result: Result; words: ReadonlyArray<string>; onPress: () => void }) {
  const { Pressable, Typo, View } = crack();
  const { result, words } = props;
  const name =
    result.title === result.work || !result.work
      ? result.title
      : `${result.title} · ${result.work}`;
  // Markdown's marks say nothing in a few lines of plain text.
  const parts = partsOf(
    result.snippet.replace(/[*`#\s]+/g, (marks) => (/\s/.test(marks) ? ' ' : '')),
    words,
  );
  return (
    <Pressable
      accessibilityRole="button"
      pressedEffect
      gap={4}
      ph={20}
      pv={12}
      onPress={props.onPress}
    >
      <View row items="center" gap={8}>
        <Typo flex={1} size="sm" weight="medium" numberOfLines={1}>
          {name}
        </Typo>
        <Typo size="xs" fontColor="mutedForeground">
          {dateOf(result.id)}
        </Typo>
      </View>
      <Typo size="xs" fontColor="lineGray1" numberOfLines={3}>
        {result.role === 'user' ? '나: ' : ''}
        {parts.map((part, at) =>
          part.match ? (
            <Typo key={at} size="xs" weight="semibold" fontColor="brand">
              {part.text}
            </Typo>
          ) : (
            part.text
          ),
        )}
      </Typo>
    </Pressable>
  );
}

export function searchScreen(store: SearchStore, orm: Orm, onError: (message: string) => void) {
  function SearchPage(props: { navigation: Navigation }) {
    const { navigation } = props;
    const { FlatList, Keyboard } = native();
    const { Divider, InputBar, NavigationHeader, View } = crack();
    const Layout = keyboardScreenLayout();
    const sync = useSyncExternalStore(store.subscribe, store.snapshot);
    const [query, setQuery] = useState('');
    const [limit, setLimit] = useState(PAGE);
    const [found, setFound] = useState<Found | null>(null);
    const [failed, setFailed] = useState(false);
    const words = useMemo(() => wordsOf(query), [query]);
    const searched = useRef('');

    useEffect(() => {
      store.open();
      // A chat opened from a result may have gone on meanwhile.
      return navigation.addListener('focus', () => store.sync());
    }, []);

    const { account } = sync;
    useEffect(() => {
      if (account === undefined || !words.length) {
        setFound(null);
        setFailed(false);
        return undefined;
      }
      let current = true;
      const run = async () => {
        try {
          const results = await search(orm, account, words, limit);
          if (current) {
            setFound({ words, results, limit });
            setFailed(false);
          }
        } catch (error) {
          onError(`Cannot search: ${errorMessage(error)}`);
          if (current) {
            setFailed(true);
          }
        }
      };
      const timer = setTimeout(() => void run(), searched.current === query ? 0 : TYPING_MS);
      searched.current = query;
      return () => {
        current = false;
        clearTimeout(timer);
      };
    }, [account, words, limit, sync.state, Math.floor(sync.read / REFRESH_CHATS)]);

    const open = async (result: Result) => {
      Keyboard.dismiss();
      try {
        const row = await orm
          .select({ text: message.text })
          .from(message)
          .where(and(eq(message.chatId, result.chatId), eq(message.id, result.id)))
          .get();
        if (openResult(result, row?.text ?? '', found?.words ?? words)) {
          return;
        }
      } catch (error) {
        onError(`Cannot open a result: ${errorMessage(error)}`);
      }
      showToast('채팅방을 열지 못했어요', 'error');
    };

    const busy = sync.state === 'checking' || sync.state === 'reading';
    let empty = (
      <Notice
        title="지난 대화를 찾아보세요"
        text="스토리 채팅과 캐릭터챗의 모든 메시지에서 찾아요"
      />
    );
    if (failed) {
      empty = <Notice title="검색하지 못했어요" text="검색어를 바꿔 다시 시도해 주세요" />;
    } else if (found && !busy) {
      empty = <Notice title="검색 결과가 없어요" />;
    } else if (found) {
      empty = <Notice title="아직 찾지 못했어요" text="대화를 더 읽으면서 계속 찾고 있어요" />;
    } else if (words.length && (busy || account !== undefined)) {
      empty = (
        <View items="center" pv={48}>
          <Spinner />
        </View>
      );
    }
    return (
      <Layout>
        <NavigationHeader
          variant="back"
          divider
          onBackPress={() => navigation.goBack()}
          title={
            <View style={{ paddingRight: 16 }}>
              <InputBar
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                placeholder={SEARCH_LABEL}
                accessibilityLabel={SEARCH_LABEL}
                value={query}
                onChangeText={(text) => {
                  setQuery(text);
                  setLimit(PAGE);
                }}
              />
            </View>
          }
        />
        <SyncStatus sync={sync} onRetry={() => store.sync()} />
        <FlatList
          data={failed ? [] : (found?.results ?? [])}
          keyExtractor={(result) => `${result.chatId}:${result.id}`}
          renderItem={({ item }) => (
            <ResultRow result={item} words={found?.words ?? []} onPress={() => void open(item)} />
          )}
          ItemSeparatorComponent={Divider}
          ListEmptyComponent={empty}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingBottom: 48 }}
          onEndReached={() => {
            if (found && found.limit === limit && found.results.length === limit) {
              setLimit(limit + PAGE);
            }
          }}
        />
      </Layout>
    );
  }
  return defineScreen('chat-search/search', SearchPage);
}
