// The lists the player picks a chat profile from: Crack's search box and rows, with a row of tags to
// filter by, the profile's tags on its row, and the profiles grouped by the stories they are linked to.
//
// In Crack, a story's or character's page opens ChatProfileSelectSheet (module 7632), which draws its
// own list, and the profile screens of a story chat, a character chat, and 채팅방 설정 share
// ChatProfileListSections (module 8726). Both are plain functions that draw a search box above a
// scroll view of sections of ChatProfileRow (module 7633), so this keeps what they render and
// changes what is in the scroll view.
import { crack, crackIcon } from '../../lib/crack.ts';
import { crackExport } from '../../lib/modules.ts';
import {
  childrenOf,
  cloneElement,
  Fragment,
  h,
  isFunctionComponent,
  native,
  replaceElement,
  useState,
  useSyncExternalStore,
  withChildren,
} from '../../lib/react.ts';
import type { AnyElement, Component, Node } from '../../lib/react.ts';
import { toggled } from '../../lib/util.ts';
import { countTags, isLinked, NO_DETAILS } from './details.ts';
import type { Details, DetailsStore } from './details.ts';

const LinkIcon = crackIcon('linkStroke');
const UpIcon = crackIcon('arrowShortUpStroke');
const DownIcon = crackIcon('arrowShortDownStroke');

/** A chat profile as Crack's server gives it, the player's own or one a creator recommends. */
export interface ChatProfile {
  _id: string;
  name: string;
  information?: string | null;
  imageUrl?: string | null;
}

/** An item of the menu that "…" opens on a row. */
export interface MenuItem {
  key: string;
  label: string;
  onPress: () => void;
}

/** A profile in the list, as Crack would draw it. */
export interface Entry {
  kind: 'mine' | 'recommended';
  profile: ChatProfile;
  /** The profile's name with the player's in place of Crack's placeholder. */
  name: string;
  /** What Crack marks the profile in use with, such as "현재". */
  badge?: string;
  menuItems: ReadonlyArray<MenuItem>;
  onPress: () => void;
}

interface RowProps {
  badge?: string;
  imageUrl?: string | null;
  menuItems: ReadonlyArray<MenuItem>;
  name: string;
  summary: string;
  onPress: () => void;
}

export interface PickerDeps {
  details: DetailsStore;
  /** Links a profile to a story, or takes the link away. */
  toggleLink: (profileId: string, storyId: string) => void;
}

interface PickerOptions {
  /** What Crack's list rendered. */
  node: Node;
  entries: ReadonlyArray<Entry>;
  query: string;
  /** The story the profile is picked for, when it is for one. */
  storyId: string | undefined;
}

const isTextColumn = ({ props }: AnyElement): boolean =>
  props.flex === 1 && props.gap === 4 && props.pointerEvents === 'box-none';

const isList = ({ props }: AnyElement): boolean =>
  'keyboardShouldPersistTaps' in props && 'contentContainerStyle' in props;

/** Crack's row with `children` under the profile's text. */
function ProfileRow(props: RowProps & { Row: (props: RowProps) => Node; children?: Node }): Node {
  const { Row, children, ...row } = props;
  // Crack's row renders as part of this component, hooks and all, so its text column can be added to.
  const node = Row(row);
  return (
    replaceElement(node, isTextColumn, (column) =>
      withChildren(column, ...childrenOf(column), children),
    ) ?? node
  );
}

/** What a profile's row shows under Crack's text. `query` is what the memo was found by, if it was. */
function RowDetails(props: { details: Details; query: string; showsStories: boolean }) {
  const { Badge, ThemedIcon, Typo, View } = crack();
  const { tags, memo, stories } = props.details;
  const others = stories.length - 1;
  const showsMemo = props.query !== '' && memo.toLowerCase().includes(props.query);
  const showsStories = props.showsStories && stories.length > 0;
  if (!showsMemo && !showsStories && !tags.length) {
    return null;
  }
  return (
    <View gap={4} pointerEvents="none">
      {showsMemo ? (
        <Typo size="xs" fontColor="mutedForeground" numberOfLines={2}>
          {`메모 · ${memo}`}
        </Typo>
      ) : null}
      {showsStories ? (
        <View row items="center" gap={4}>
          <ThemedIcon icon={LinkIcon} color="lineGray2" size={12} />
          <Typo size="xs" fontColor="lineGray2" numberOfLines={1} flex={1}>
            {others ? `${stories[0].name} 외 ${others}개` : stories[0].name}
          </Typo>
        </View>
      ) : null}
      {tags.length && Badge ? (
        <View row gap={4} style={{ flexWrap: 'wrap' }}>
          {tags.map((tag) => (
            <Badge key={tag} label={tag} type="secondary" size="medium" />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function TagFilter(props: {
  counts: ReadonlyArray<readonly [tag: string, count: number]>;
  chosen: ReadonlyArray<string>;
  onToggle: (tag: string) => void;
}) {
  const { ScrollView } = native();
  const { Chip } = crack();
  if (!Chip) {
    return null;
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      // Crack leaves 16 under its search box; the tags go 12 under it.
      style={{ flexGrow: 0, flexShrink: 0, marginTop: -4, marginBottom: 12 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}
    >
      {props.counts.map(([tag, count]) => {
        const selected = props.chosen.includes(tag);
        return (
          <Chip
            key={tag}
            label={`${tag} ${count}`}
            size="small"
            variant={selected ? 'primary' : 'outline'}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => props.onToggle(tag)}
          />
        );
      })}
    </ScrollView>
  );
}

/** The heading of a group, as Crack's ChatProfileSectionHeader (module 7639) looks. */
function Heading(props: { label: string; count: number }) {
  const { Typo, View } = crack();
  return (
    <View row items="center" gap={6} ph={20} pv={4}>
      <Typo weight="semibold" fontColor="primary" leading="none">
        {props.label}
      </Typo>
      <Typo weight="semibold" fontColor="lineGray3" leading="none">
        {String(props.count)}
      </Typo>
    </View>
  );
}

interface Group {
  key: string;
  label: string;
  entries: ReadonlyArray<Entry>;
}

/** A hook: what Crack's list rendered, with the plugin's tags and groups in place of its sections. */
export function usePicker(
  { details, toggleLink }: PickerDeps,
  { node, entries, query, storyId }: PickerOptions,
): Node {
  const all = useSyncExternalStore(details.subscribe, details.all);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [showsOthers, setShowsOthers] = useState(false);
  const Row = crackExport<Component<RowProps>>('ChatProfileRow');
  const summaryOf = crackExport<(profile: ChatProfile) => string>('buildChatProfileSummary');
  // Crack has loaded both by the time it drew a row. Its heading and its empty list load only when it
  // draws them, which it may never do, so this draws its own.
  if (!entries.length || !isFunctionComponent<RowProps>(Row) || !summaryOf) {
    return node;
  }
  const { EmptyCase, Pressable, ThemedIcon, Typo, View } = crack();

  const detailsOf = ({ kind, profile }: Entry): Details =>
    (kind === 'mine' && all[profile._id]) || NO_DETAILS;
  const counts = countTags(entries.map(detailsOf));
  // A tag taken off its last profile, in the editor above this screen, filters no more.
  const chosen = counts.map(([tag]) => tag).filter((tag) => picked.has(tag));
  const sought = query.trim().toLowerCase();
  const isFiltered = sought !== '' || chosen.length > 0;

  const matches = (entry: Entry): boolean => {
    const { tags, memo } = detailsOf(entry);
    const { name, information } = entry.profile;
    return (
      chosen.every((tag) => tags.includes(tag)) &&
      [entry.name, name, information ?? '', memo, ...tags].some((text) =>
        text.toLowerCase().includes(sought),
      )
    );
  };

  /** The profiles for other stories only, folded away. The one in use always shows. */
  const others = storyId
    ? entries.filter((entry) => {
        const details = detailsOf(entry);
        return !entry.badge && details.stories.length > 0 && !isLinked(details, storyId);
      })
    : [];

  function groupsOf(): Array<Group> {
    if (isFiltered) {
      return [{ key: 'found', label: '검색 결과', entries: entries.filter(matches) }];
    }
    const mine = entries.filter(({ kind }) => kind === 'mine');
    const linked = mine.filter((entry) => storyId && isLinked(detailsOf(entry), storyId));
    return [
      { key: 'linked', label: '이 스토리에 연결한 프로필', entries: linked },
      {
        key: 'recommended',
        label: '제작자 추천',
        entries: entries.filter(({ kind }) => kind === 'recommended'),
      },
      {
        key: 'mine',
        label: '내 프로필',
        entries: mine.filter((entry) => !linked.includes(entry) && !others.includes(entry)),
      },
    ];
  }

  const groups = groupsOf().filter((group) => group.entries.length > 0);
  const folded = isFiltered ? [] : others;

  const rows = (shown: ReadonlyArray<Entry>) => (
    <View gap={4} ph={8}>
      {shown.map((entry) => {
        const { kind, profile } = entry;
        const own = detailsOf(entry);
        const linkItem: MenuItem | null =
          kind === 'mine' && storyId
            ? {
                key: 'link',
                label: isLinked(own, storyId) ? '이 스토리 연결 해제' : '이 스토리에 연결',
                onPress: () => toggleLink(profile._id, storyId),
              }
            : null;
        return (
          <ProfileRow
            key={`${kind}-${profile._id}`}
            Row={Row}
            badge={entry.badge}
            imageUrl={profile.imageUrl}
            menuItems={
              linkItem
                ? [...entry.menuItems.slice(0, 1), linkItem, ...entry.menuItems.slice(1)]
                : entry.menuItems
            }
            name={entry.name}
            summary={summaryOf(profile)}
            onPress={entry.onPress}
          >
            {own === NO_DETAILS ? null : (
              <RowDetails details={own} query={sought} showsStories={!storyId} />
            )}
          </ProfileRow>
        );
      })}
    </View>
  );

  const isEmpty = groups.length === 0 && folded.length === 0;
  const body = isEmpty ? (
    <View pt={64}>
      {EmptyCase ? (
        <EmptyCase title="검색 결과가 없어요" description="다른 검색어나 태그로 찾아보세요" />
      ) : null}
    </View>
  ) : (
    <Fragment>
      {groups.map((group) => (
        <View key={group.key} gap={4}>
          <Heading label={group.label} count={group.entries.length} />
          {rows(group.entries)}
        </View>
      ))}
      {folded.length ? (
        <View key="others" gap={4}>
          <Pressable
            row
            items="center"
            gap={6}
            ph={20}
            pv={8}
            pressedEffect
            accessibilityRole="button"
            accessibilityLabel="다른 스토리에 연결한 프로필"
            accessibilityState={{ expanded: showsOthers }}
            onPress={() => setShowsOthers(!showsOthers)}
          >
            <Typo size="sm" weight="medium" fontColor="lineGray1" leading="none">
              다른 스토리에 연결한 프로필
            </Typo>
            <Typo size="sm" weight="medium" fontColor="lineGray3" leading="none" flex={1}>
              {String(folded.length)}
            </Typo>
            <ThemedIcon icon={showsOthers ? UpIcon : DownIcon} color="lineGray2" size={16} />
          </Pressable>
          {showsOthers ? rows(folded) : null}
        </View>
      ) : null}
    </Fragment>
  );

  return (
    replaceElement(node, isList, (list) => (
      <Fragment>
        {counts.length ? (
          <TagFilter
            counts={counts}
            chosen={chosen}
            onToggle={(tag) => setPicked(toggled(new Set(chosen), tag))}
          />
        ) : null}
        {cloneElement(
          list,
          {
            contentContainerStyle: {
              gap: 24,
              paddingTop: counts.length ? 8 : 0,
              paddingBottom: 16,
            },
          },
          body,
        )}
      </Fragment>
    )) ?? node
  );
}
