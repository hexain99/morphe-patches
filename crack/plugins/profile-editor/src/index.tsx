// Tags, a memo, and linked stories for the player's chat profiles (대화 프로필), to find a profile by
// wherever one is picked for a chat. They are kept on the device by the profile's ID, apart from the
// profile itself, so neither Crack nor a story's AI gets them.
//
// A party chat has no profile to pick: the player writes a name and details for each.
import { showToast } from '../../lib/crack.ts';
import { nativeCrackRequest } from '../../lib/crack-chat.ts';
import { crackHook, useScreenRoute } from '../../lib/chat-screen.ts';
import { pluginDocuments } from '../../lib/documents.ts';
import { crackExport, hookFunction, watchCrackCall } from '../../lib/modules.ts';
import {
  cloneElement,
  h,
  isElement,
  isFunctionComponent,
  replaceElement,
  useState,
  wrapFunction,
} from '../../lib/react.ts';
import type { AnyElement, Node } from '../../lib/react.ts';
import { nativeUserFiles } from '../../lib/user-files.ts';
import { errorMessage } from '../../lib/util.ts';
import { createApi } from './api.ts';
import { createDetailsStore, isLinked, withoutStory, withStory } from './details.ts';
import { installForm, storyOf } from './form.tsx';
import type { LogContext } from './form.tsx';
import { migrations } from './migrations.ts';
import { usePicker } from './picker.tsx';
import type { ChatProfile, Entry, MenuItem, PickerDeps } from './picker.tsx';
import { installScreens } from './screens.tsx';

const SEARCH_PLACEHOLDER = '이름, 정보, 태그, 메모로 검색';

/** What ChatProfileSelectSheet gives the component that draws it. */
interface SheetViewProps {
  current?: { kind: Entry['kind']; profile: ChatProfile };
  getMenuItems: (selected: {
    kind: Entry['kind'];
    profile: ChatProfile;
  }) => ReadonlyArray<MenuItem>;
  profiles: ReadonlyArray<ChatProfile>;
  recommendedProfiles: ReadonlyArray<ChatProfile>;
  query: string;
  userName: string;
  onClose: () => void;
  onSelect: (selection: { id: string; kind: Entry['kind'] }) => void;
}

/** A row of ChatProfileListSections. */
interface SectionRow {
  kind: Entry['kind'];
  profile: ChatProfile;
  displayName: string;
  isCurrent: boolean;
}

interface ListSectionsProps {
  currentBadge: string;
  sections: ReadonlyArray<{ rows: ReadonlyArray<SectionRow> }>;
  getRowMenuItems: (row: SectionRow) => ReadonlyArray<MenuItem>;
  onPressRow: (row: SectionRow) => void;
}

const isSheetView = (
  node: Node,
): node is AnyElement & { props: SheetViewProps; type: (props: SheetViewProps) => Node } =>
  isElement(node) && isFunctionComponent(node.type) && 'recommendedProfiles' in node.props;

/** What is typed in the search box that a list of Crack's drew. */
function queryOf(node: Node): string {
  let query = '';
  replaceElement(
    node,
    ({ props }) => typeof props.query === 'string',
    (box) => {
      query = String(box.props.query);
      return box;
    },
  );
  return query;
}

/** The entries of Crack's sheet, which closes with a choice. */
function entriesOfSheet(props: SheetViewProps): Array<Entry> {
  const { current, getMenuItems, onClose, onSelect, profiles, recommendedProfiles } = props;
  const nameOf = crackExport<(name: string, userName: string) => string>('replaceUserPlaceholder');
  const entry = (kind: Entry['kind'], profile: ChatProfile, name: string): Entry => ({
    kind,
    profile,
    name,
    badge: current?.kind === kind && current.profile._id === profile._id ? '현재' : undefined,
    menuItems: getMenuItems({ kind, profile }),
    onPress: () => {
      onSelect({ id: profile._id, kind });
      onClose();
    },
  });
  return [
    ...recommendedProfiles.map((profile) =>
      entry('recommended', profile, nameOf?.(profile.name, props.userName) ?? profile.name),
    ),
    ...profiles.map((profile) => entry('mine', profile, profile.name)),
  ];
}

const entriesOfSections = (props: ListSectionsProps): Array<Entry> =>
  props.sections
    .flatMap(({ rows }) => rows)
    .map((row) => ({
      kind: row.kind,
      profile: row.profile,
      name: row.displayName,
      badge: row.isCurrent ? props.currentBadge : undefined,
      menuItems: props.getRowMenuItems(row),
      onPress: () => props.onPressRow(row),
    }));

/** What Crack's useGetEpisodeChat gives. */
interface EpisodeChat {
  chat?: { story?: { _id: string } | null } | null;
}

/** A hook: the story of the story chat whose profile is being picked, or undefined on another screen. */
function useStoryOfScreen(): string | undefined {
  const route = useScreenRoute();
  // Kept for as long as the list shows, since a hook that loads later would change the hooks it runs.
  const [useGetEpisodeChat] = useState<(chatId?: string) => EpisodeChat | undefined>(() =>
    crackHook<EpisodeChat>('useGetEpisodeChat'),
  );
  // A character chat picks its profile on a screen of its own.
  const chatId = route?.name === 'ChatProfileSettingScreen' ? route.params?.chatId : undefined;
  return useGetEpisodeChat(chatId)?.chat?.story?._id;
}

palace.plugin({
  id: 'profile-editor',
  name: 'Profile editor',

  init(plugin) {
    const { backup, db, logger, onCleanup } = plugin;
    const warn = (message: string) => logger.warn(message);
    const details = createDetailsStore(pluginDocuments(db, migrations), (message) =>
      logger.error(message),
    );
    backup(details.backup);
    const api = createApi(nativeCrackRequest());

    async function toggleLink(profileId: string, storyId: string) {
      const profile = details.of(profileId);
      if (isLinked(profile.get(), storyId)) {
        profile.change((current) => withoutStory(current, storyId));
        showToast('이 스토리와 연결을 해제했어요', 'ok');
        return;
      }
      try {
        const story = await api.story(storyId);
        profile.change((current) => withStory(current, story));
        showToast('이 스토리에 연결했어요', 'ok');
      } catch (error) {
        showToast(`스토리에 연결하지 못했어요 — ${errorMessage(error)}`, 'error');
      }
    }
    const deps: PickerDeps = {
      details,
      toggleLink: (profileId, storyId) => void toggleLink(profileId, storyId),
    };

    function Sheet(props: {
      View: (props: SheetViewProps) => Node;
      view: SheetViewProps;
      storyId: string | undefined;
    }): Node {
      const { View, view, storyId } = props;
      const node = View(view);
      return usePicker(deps, { node, entries: entriesOfSheet(view), query: view.query, storyId });
    }

    onCleanup(
      wrapFunction<{ logContext: LogContext }>('ChatProfileSelectSheet', (SelectSheet) => {
        return function ProfileEditorSheet(props) {
          const node = SelectSheet(props);
          return isSheetView(node) ? (
            <Sheet View={node.type} view={node.props} storyId={storyOf(props.logContext)} />
          ) : (
            node
          );
        };
      }),
    );
    onCleanup(
      wrapFunction<ListSectionsProps>('ChatProfileListSections', (ListSections) => {
        return function ProfileEditorList(props) {
          const node = ListSections(props);
          const storyId = useStoryOfScreen();
          return usePicker(deps, {
            node,
            entries: entriesOfSections(props),
            query: queryOf(node),
            storyId,
          });
        };
      }),
    );
    onCleanup(
      wrapFunction('ChatProfileSearchField', (SearchField) => {
        return function ProfileEditorSearchField(props: object) {
          const node = SearchField(props);
          return (
            replaceElement(
              node,
              (element) => 'placeholder' in element.props,
              (input) => cloneElement(input, { placeholder: SEARCH_PLACEHOLDER }),
            ) ?? node
          );
        };
      }),
    );

    const screens = installScreens({ api, details, files: nativeUserFiles() });
    onCleanup(screens.remove);
    const form = installForm({ details, openStories: screens.openStories });
    onCleanup(form.remove);

    hookFunction<{ isChatProfileFormDirty: () => boolean }>(
      plugin,
      'isChatProfileFormDirty',
      (exports) =>
        palace.patcher.after(
          exports,
          'isChatProfileFormDirty',
          (isDirty) => isDirty || form.isRenderingChanged(),
        ),
    );
    // What the form's button sends for a profile that exists: its changes, or a new chat with it.
    for (const name of ['patchChatProfile', 'postChat', 'postCharacterChat']) {
      hookFunction<Record<string, (params: { chatProfileId?: string }) => Promise<unknown>>>(
        plugin,
        name,
        (exports) =>
          palace.patcher.after(exports, name, (answered, [{ chatProfileId: id }]) => {
            const written = id === undefined ? undefined : form.writtenFor(id);
            if (id !== undefined && written) {
              answered.then(
                () => details.set({ [id]: written }),
                () => {},
              );
            }
            return undefined;
          }),
      );
    }
    // A new profile gets its ID from Crack's server, which answers with the profile.
    hookFunction<{ postChatProfile: () => Promise<{ _id?: string } | null> }>(
      plugin,
      'postChatProfile',
      (exports) =>
        palace.patcher.after(exports, 'postChatProfile', (created) => {
          const written = form.writtenFor();
          if (written) {
            created
              .then(async (profile) => {
                // Crack's own form also makes do without the ID, by looking for the latest profile.
                const id = profile?._id ?? (await api.profileIds())[0];
                if (id) {
                  details.set({ [id]: written });
                }
              })
              .catch((error: unknown) =>
                warn(`The new profile's details were not kept: ${errorMessage(error)}`),
              );
          }
          return undefined;
        }),
    );
    onCleanup(
      watchCrackCall<{ chatProfileId: string }, unknown>(
        'deleteChatProfile',
        warn,
        ({ chatProfileId }) => details.remove(chatProfileId),
      ),
    );
  },
});
