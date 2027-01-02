// Opens the website of a story from its chat: a button next to the menu in the header shows, inside
// the app, the page that the first linked image of the story's 정보 tab leads to, passing over links to
// YouTube. Its switch, off at first, is on the screen 편의 기능 of the qol plugin.
//
// In Crack:
//   - EpisodeChat (module 8084) is what a story chat's screen draws, inside the providers of its state.
//   - EpisodeChatHeader (module 8247) gives NavigationHeader a RightSlot, a row whose last button is
//     the menu.
//   - The story's detailDescription is the markdown under 상세 설명 in the 정보 tab. The chat's screen
//     asks for the story itself, with useGetStory (modules 7124 and 7825), whose query this shares.
//   - A screen pushed over the chat's would lose its page each time it closes, so the page is a layer
//     of the chat's own screen. It stays mounted, out of sight while closed, until the chat closes.
//   - CoreWebView (module 6534) gives its page Crack's native bridge, and Crack's own pages the login
//     token. A story's page is anyone's, so this draws react-native-webview's own WebView (module 5412).
import { master as globe } from '@master/icons/data/native/24/sharp/globe';
import { master as refresh } from '@master/icons/data/native/24/sharp/refresh';
import type { RefObject } from 'react';
import { crackHook } from '../../lib/chat-screen.ts';
import { crack, findDesignSystem, keyboardScreenLayout, masterIcon } from '../../lib/crack.ts';
import { pluginDocuments } from '../../lib/documents.ts';
import { IconAction } from '../../lib/kit.tsx';
import { crackExport } from '../../lib/modules.ts';
import {
  childrenOf,
  cloneElement,
  createContext,
  h,
  isElement,
  native,
  replaceElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  withChildren,
  wrapFunction,
} from '../../lib/react.ts';
import type { Component } from '../../lib/react.ts';
import type { Navigation } from '../../lib/screen.tsx';
import { createSettingsStore } from '../../lib/settings.ts';
import { errorMessage, isRecord } from '../../lib/util.ts';
import { getQol } from '../../qol/src/api.ts';
import { migrations } from './migrations.ts';

const LABEL = '스토리 웹페이지';
const GlobeIcon = masterIcon(globe);
const RefreshIcon = masterIcon(refresh);

interface Token {
  type: string;
  href?: string;
  tokens?: Array<Token>;
}

/** The marked that Crack draws its markdown with, 5.0.5, as far as this uses it. */
interface Marked {
  lexer: (source: string, options: { gfm: boolean; breaks: boolean }) => Array<Token>;
  walkTokens: (tokens: Array<Token>, visit: (token: Token) => void) => unknown;
}

interface Story {
  detailDescription?: string;
}

type UseGetStory = (options: { storyId: string }) => { character?: Story };

interface WebViewHandle {
  goBack(): void;
  reload(): void;
  injectJavaScript(script: string): void;
}

type WebView = Component<{
  ref: RefObject<WebViewHandle | null>;
  source: { uri: string };
  allowsFullscreenVideo: boolean;
  setSupportMultipleWindows: boolean;
  onNavigationStateChange(state: { title: string; canGoBack: boolean }): void;
  onRenderProcessGone(): void;
}>;

/** Tells react-native-webview by its default export from Storybook's icon of the same name. */
const definesWebView = Object.assign(
  (exports: unknown): exports is { WebView: WebView } =>
    isRecord(exports) && exports.WebView !== undefined && exports.WebView === exports.default,
  { needs: 'WebView' },
);

/** An address on YouTube, where authors link trailers and music rather than the story's website. */
const YOUTUBE = /^https?:\/\/([\w-]+\.)*(youtube\.com|youtube-nocookie\.com|youtu\.be)(?![\w.-])/i;

/**
 * The website that the first linked image of a story's 상세 설명 leads to, passing over YouTube, or
 * null when no image is a link to one. Undefined when Crack's marked cannot be found.
 */
function websiteOf({ detailDescription = '' }: Story): string | null | undefined {
  const [marked] = palace.modules.lookupModule(
    palace.modules.withProps<Marked>('lexer', 'walkTokens'),
  );
  if (!marked) {
    return undefined;
  }
  let website: string | null = null;
  marked.walkTokens(
    marked.lexer(detailDescription, { gfm: true, breaks: true }),
    ({ type, href = '', tokens }) => {
      if (
        website === null &&
        type === 'link' &&
        /^https?:\/\//i.test(href) &&
        !YOUTUBE.test(href) &&
        tokens?.some((inner) => inner.type === 'image')
      ) {
        website = href;
      }
    },
  );
  return website;
}

/** The page over the chat, with a header that closes it. Closed, it keeps running out of sight. */
function StoryPage(props: { WebView: WebView; url: string; shown: boolean; onClose: () => void }) {
  const { WebView, url, shown, onClose } = props;
  const { BackHandler, StyleSheet, View } = native();
  const { NavigationHeader } = crack();
  const Layout = keyboardScreenLayout();
  const navigation = crackHook<Navigation>('useRootNavigation')();
  const web = useRef<WebViewHandle | null>(null);
  const canGoBack = useRef(false);
  const [title, setTitle] = useState('');
  /** Counts the times Android ended the page's process, after which only a new web view draws. */
  const [ended, setEnded] = useState(0);
  // A new object would take a page the user has moved on from back to the start.
  const source = useMemo(() => ({ uri: url }), [url]);
  const close = () => {
    // Otherwise the keyboard stays up over the chat and types into the page.
    web.current?.injectJavaScript('document.activeElement?.blur(); true;');
    onClose();
  };
  useEffect(() => {
    if (!shown) {
      return undefined;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigation?.isFocused() === false) {
        return false;
      }
      if (canGoBack.current) {
        web.current?.goBack();
      } else {
        close();
      }
      return true;
    });
    return () => subscription.remove();
  }, [shown]);
  return (
    <View
      collapsable={false}
      pointerEvents={shown ? 'auto' : 'none'}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, { opacity: shown ? 1 : 0 }]}
    >
      <Layout>
        <NavigationHeader
          variant="back"
          title={title || LABEL}
          divider
          onBackPress={close}
          RightSlot={
            <IconAction
              icon={RefreshIcon}
              size="large"
              iconColor="primary"
              label="새로고침"
              onPress={() => web.current?.reload()}
            />
          }
        />
        <WebView
          key={ended}
          ref={web}
          source={source}
          allowsFullscreenVideo
          // A link that asks for a new window opens in this one, not in the phone's browser.
          setSupportMultipleWindows={false}
          onNavigationStateChange={(state) => {
            canGoBack.current = state.canGoBack;
            setTitle(state.title);
          }}
          onRenderProcessGone={() => {
            canGoBack.current = false;
            setEnded((count) => count + 1);
          }}
        />
      </Layout>
    </View>
  );
}

function init({ backup, db, logger, onCleanup }: PalacePluginApi) {
  const documents = pluginDocuments(db, migrations);
  const settings = createSettingsStore({
    documents,
    parse: (stored) => ({ on: isRecord(stored) && stored.on === true }),
    report: (message) => logger.error(message),
  });
  backup(settings.backup);
  /** A hook: whether the user wants the button. */
  const useOn = () => useSyncExternalStore(settings.subscribe, () => settings.get().on);
  const warn = (error: unknown) =>
    logger.warn(`Cannot keep a story's website: ${errorMessage(error)}`);
  /** Opens the page of the chat a component is in, or null while the chat has none to open. */
  const OpenPage = createContext<(() => void) | null>(null);
  /** The one of Crack's two copies that was found first, since a component must keep to its hooks. */
  let useGetStory: UseGetStory | undefined;

  /**
   * A hook: the website of the chat's story, or null when it has none. The one found when a chat of
   * the story was last open stands in until Crack has the story.
   */
  function useWebsite(): string | null {
    const storyId =
      crackHook<{ characterInfo?: { characterId: string } }>('useEpisodeChatDataState')()
        ?.characterInfo?.characterId ?? '';
    useGetStory ??= crackExport<UseGetStory>('useGetStory');
    const story = useGetStory?.({ storyId }).character;
    const found = useMemo(() => story && websiteOf(story), [story]);
    const [stored, setStored] = useState<string | null>(null);
    const name = `website:${storyId}`;
    useEffect(() => {
      documents.read(name).then(setStored, warn);
    }, [name]);
    useEffect(() => {
      if (found !== undefined) {
        (found === null ? documents.remove(name) : documents.write(name, found)).catch(warn);
      }
    }, [name, found]);
    return found === undefined ? stored : found;
  }

  onCleanup(
    palace.react.wrapComponent<Component<object>>('EpisodeChat', (Chat) => {
      return function StoryPageChat(props: object) {
        const { Keyboard, View } = native();
        const on = useOn();
        const website = useWebsite();
        /** The page the user opened, which stays when the story's website changes. */
        const [opened, setOpened] = useState<string | null>(null);
        const [shown, setShown] = useState(false);
        const WebView =
          findDesignSystem() && palace.modules.lookupModule(definesWebView)[0]?.WebView;
        const url = on && WebView ? (opened ?? website) : null;
        const open = useMemo(
          () =>
            url === null
              ? null
              : () => {
                  Keyboard.dismiss();
                  setOpened(url);
                  setShown(true);
                },
          [url],
        );
        return (
          <OpenPage.Provider value={open}>
            <View
              style={{ flex: 1 }}
              importantForAccessibility={on && shown ? 'no-hide-descendants' : 'auto'}
            >
              {h(Chat, props)}
            </View>
            {on && WebView && opened !== null ? (
              <StoryPage
                WebView={WebView}
                url={opened}
                shown={shown}
                onClose={() => setShown(false)}
              />
            ) : null}
          </OpenPage.Provider>
        );
      };
    }),
  );
  onCleanup(
    wrapFunction('EpisodeChatHeader', (Header) => {
      return function StoryPageHeader(props: object) {
        // Crack's header renders as part of this component, hooks and all, so its buttons can be changed.
        const header = Header(props);
        const open = useContext(OpenPage);
        if (!open) {
          return header;
        }
        const { Pressable, ThemedIcon } = crack();
        const button = (
          <Pressable
            accessibilityLabel={LABEL}
            accessibilityRole="button"
            hitSlop={8}
            onPress={open}
          >
            <ThemedIcon icon={GlobeIcon} color="lineGray1" size={24} />
          </Pressable>
        );
        return (
          replaceElement(
            header,
            (element) => isElement(element.props.RightSlot),
            (bar) => {
              const { RightSlot: row } = bar.props;
              if (!isElement(row)) {
                return bar;
              }
              const buttons = childrenOf(row);
              return cloneElement(bar, {
                RightSlot: withChildren(row, ...buttons.slice(0, -1), button, ...buttons.slice(-1)),
              });
            },
          ) ?? header
        );
      };
    }),
  );

  const undo = getQol()?.addSetting('채팅', function StoryPageSetting() {
    const { Switch } = crack();
    return (
      <Switch
        label="스토리 웹페이지 버튼"
        description="스토리 정보 탭의 첫 번째 링크 이미지가 여는 웹페이지를 스토리 채팅 위에서 봅니다. 메뉴 옆의 지구본 버튼으로 열고, 닫아도 채팅을 나갈 때까지 보던 상태가 유지됩니다."
        value={useOn()}
        onValueChange={(on) => settings.change(() => ({ on }))}
      />
    );
  });
  if (undo) {
    onCleanup(undo);
  }
}

palace.plugin({ id: 'story-page', name: 'Story website', init });
