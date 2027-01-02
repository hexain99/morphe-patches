// 이 채팅의 기억: the page with the list, the graph, and the history of a room's memories as its tabs.
import type { ScrollView } from 'react-native';
import { crack, crackIcon, findTabs, keyboardScreenLayout } from '../../../../lib/crack.ts';
import { IconAction } from '../../../../lib/kit.tsx';
import { h, native, useEffect, useRef, useState } from '../../../../lib/react.ts';
import { defineScreen, ScreenPage, useVisits } from '../../../../lib/screen.tsx';
import type { Navigation } from '../../../../lib/screen.tsx';
import { MEMORY_TITLE } from '../words.ts';
import { Memory } from './memory-list.tsx';
import type { MemoryState } from './memory-list.tsx';
import { Changes } from './memory-changes.tsx';
import type { RoomParams } from './page.tsx';
import { Graph } from './memory-graph.tsx';

const SEARCH_LABEL = '기억 검색';

interface MemoryParams extends RoomParams {
  /** The tab it opens on, the list unless given. */
  tab?: MemoryTab;
  /** The one entry the list shows, open, by its node, or whose card the graph opens. */
  focus?: string;
  /** The one step of the changes to show, open, by its checkpoint. */
  step?: number;
  /** Whether the list of every chat's memories opened it, where no learning starts. */
  listed?: boolean;
  /** What the screen shows, read before it opened, so it opens with its entries in place. */
  loaded?: MemoryState;
}

type MemoryTab = 'list' | 'graph' | 'changes';
const MEMORY_TABS: ReadonlyArray<[tab: MemoryTab, label: string]> = [
  ['list', '목록'],
  ['graph', '그래프'],
  ['changes', '변경 기록'],
];

/** The tabs of the memory page: Crack's own, or its buttons in a Crack without them. */
function MemoryTabs(props: { tab: MemoryTab; onChange: (tab: MemoryTab) => void }) {
  const { Button, Chip = Button, View } = crack();
  const tabs = findTabs();
  const choose = (value: string) => {
    const [next] = MEMORY_TABS.find(([tab]) => tab === value) ?? [];
    if (next && next !== props.tab) {
      props.onChange(next);
    }
  };
  return tabs ? (
    <tabs.Tabs variant="underline" value={props.tab} onValueChange={choose}>
      {MEMORY_TABS.map(([tab, label]) => (
        <tabs.TabsItem key={tab} value={tab} label={label} />
      ))}
    </tabs.Tabs>
  ) : (
    <View row gap={8} ph={20} pt={16}>
      {MEMORY_TABS.map(([tab, label]) => (
        <Chip
          key={tab}
          label={label}
          variant={tab === props.tab ? 'primary' : 'outline'}
          accessibilityRole="button"
          accessibilityState={{ selected: tab === props.tab }}
          onPress={() => choose(tab)}
        />
      ))}
    </View>
  );
}

const SearchIcon = crackIcon('searchStroke');

/**
 * What the room remembers, as a list or a graph, and how that changed. The list's search button puts
 * a search box in place of the title, which back closes before the screen.
 */
function MemoryPage(props: MemoryParams & { navigation: Navigation }) {
  const { app, chatId, navigation } = props;
  const { BackHandler } = native();
  const { InputBar, NavigationHeader, View } = crack();
  const Layout = keyboardScreenLayout();
  const visits = useVisits(navigation);
  const [tab, setTab] = useState(props.tab ?? 'list');
  const [focus, setFocus] = useState(props.focus);
  const [step, setStep] = useState(props.step);
  const [searchable, setSearchable] = useState(false);
  /** What the search box holds, or null while it is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const searching = query !== null;
  const scroll = useRef<ScrollView | null>(null);
  useEffect(() => {
    if (!searching) {
      return undefined;
    }
    // This runs before the navigator's handler, also while another screen covers this one.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) {
        return false;
      }
      setQuery(null);
      return true;
    });
    return () => subscription.remove();
  }, [searching]);
  const choose = (next: MemoryTab, node?: string) => {
    setQuery(null);
    setTab(next);
    setFocus(node);
    setStep(undefined);
  };
  const open = (node: string) => memoryScreen.open({ app, chatId, focus: node });
  const tabs = <MemoryTabs tab={tab} onChange={choose} />;
  if (tab === 'graph') {
    return (
      <Layout>
        <NavigationHeader
          variant="modal"
          title={MEMORY_TITLE}
          divider
          onBackPress={() => navigation.goBack()}
        />
        {tabs}
        <Graph app={app} chatId={chatId} focus={focus} visits={visits} onOpen={open} />
      </Layout>
    );
  }
  const header = searching ? (
    <NavigationHeader
      variant="back"
      divider
      onBackPress={() => setQuery(null)}
      title={
        <View style={{ paddingRight: 16 }}>
          <InputBar
            autoFocus
            returnKeyType="search"
            placeholder={SEARCH_LABEL}
            accessibilityLabel={SEARCH_LABEL}
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              scroll.current?.scrollTo({ y: 0, animated: false });
            }}
          />
        </View>
      }
    />
  ) : (
    <NavigationHeader
      variant="modal"
      title={MEMORY_TITLE}
      divider
      onBackPress={() => navigation.goBack()}
      RightSlot={
        tab === 'list' && searchable ? (
          <IconAction
            icon={SearchIcon}
            size="large"
            iconColor="primary"
            label={SEARCH_LABEL}
            onPress={() => setQuery('')}
          />
        ) : undefined
      }
    />
  );
  return (
    <ScreenPage
      title={MEMORY_TITLE}
      navigation={navigation}
      header={header}
      banner={tabs}
      scrollRef={scroll}
    >
      {tab === 'list' ? (
        <Memory
          app={app}
          chatId={chatId}
          focus={focus}
          loaded={props.loaded}
          query={query ?? ''}
          visits={visits}
          onSearchable={setSearchable}
          onAll={() => setFocus(undefined)}
          onAround={(node) => choose('graph', node)}
        />
      ) : (
        <Changes
          app={app}
          chatId={chatId}
          focus={step}
          listed={props.listed}
          visits={visits}
          onOpen={open}
          onAll={() => setStep(undefined)}
        />
      )}
    </ScreenPage>
  );
}

export const memoryScreen = defineScreen<MemoryParams>('hyperthymesia/memory', (props) => (
  <MemoryPage {...props.route.params} navigation={props.navigation} />
));
