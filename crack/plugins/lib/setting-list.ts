// Adding a row to Crack's settings list (SettingList), the list on the app's settings screen. More
// than one plugin adds a row, each by wrapping the list, so one plugin's wrapper may get what
// another's rendered: the list inside a fragment, next to that plugin's modal.
import { findDesignSystem } from './crack.ts';
import {
  childrenOf,
  type ElementOf,
  h,
  isElement,
  isFragment,
  isFunctionComponent,
  native,
  type Node,
  withChildren,
} from './react.ts';

/** The props of a row of the list that leads somewhere (MyPageListItem): `rightIcon` is its chevron. */
interface ListItemProps {
  title: string;
  rightIcon: Node;
  onPress?: () => void;
}

function isLinkRow(node: Node): node is ElementOf<ListItemProps> {
  if (!isElement(node)) return false;
  const props: Record<string, unknown> = node.props;
  return typeof props.title === 'string' && props.rightIcon != null;
}

function hasTitle(node: Node, title: string): boolean {
  return isElement(node) && (node.props as Record<string, unknown>).title === title;
}

/**
 * The list with the row added, or undefined when it is not groups of rows. The row goes right after
 * the row titled `after`, or, without one, first in the first group of rows that lead somewhere. It
 * is modeled on the first row that leads somewhere: the same component with the same chevron.
 * Crack's settings screen does not scroll, so the list goes in a scroll view unless it is in one.
 */
function addRow(
  list: Node,
  title: string,
  onPress: () => void,
  after?: string,
  scrolled = false,
): Node | undefined {
  if (!isElement(list)) return undefined;
  const children = childrenOf(list);
  const { ScrollView } = native();
  const isScroll = list.type === ScrollView;
  if (isFragment(list) || isScroll) {
    // Another plugin's wrapper rendered this: the list is one of the fragment's or scroll view's children.
    for (let i = 0; i < children.length; i++) {
      const changed = addRow(children[i], title, onPress, after, scrolled || isScroll);
      if (changed !== undefined)
        return withChildren(list, ...children.slice(0, i), changed, ...children.slice(i + 1));
    }
    return undefined;
  }
  const model = children
    .flatMap((group) => (isElement(group) ? childrenOf(group) : []))
    .find(isLinkRow);
  if (!model) return undefined;
  const row = h(model.type, {
    key: `plugin:${title}`,
    title,
    rightIcon: model.props.rightIcon,
    onPress,
  });
  const byAfter =
    after === undefined
      ? -1
      : children.findIndex(
          (group) => isElement(group) && childrenOf(group).some((node) => hasTitle(node, after)),
        );
  const at =
    byAfter >= 0
      ? byAfter
      : children.findIndex((group) => isElement(group) && childrenOf(group).some(isLinkRow));
  const group = children[at];
  if (!isElement(group)) return undefined;
  const rows = childrenOf(group);
  const index =
    byAfter >= 0 && after !== undefined ? rows.findIndex((node) => hasTitle(node, after)) + 1 : 0;
  const changed = withChildren(
    list,
    ...children.slice(0, at),
    withChildren(group, ...rows.slice(0, index), row, ...rows.slice(index)),
    ...children.slice(at + 1),
  );
  return scrolled ? changed : h(ScrollView, null, changed);
}

/**
 * Adds a row titled `title` to Crack's settings list, right after the row titled `after`, or first
 * among its rows without one or when there is no such row, and makes the list scroll, since the
 * added rows can push Crack's past the bottom of the screen. Crack's list renders as part of the
 * wrapper, hooks and all, so that the row goes among its rows instead of next to the list. A list
 * that is not groups of rows, as a later Crack's might be, and a Crack whose design system cannot
 * be found get no row. Returns the undo.
 */
export function registerSettingRow(title: string, onPress: () => void, after?: string): PalaceUndo {
  let registered = true;
  const unwrap = palace.react.wrapComponent<unknown>('SettingList', (SettingList) => {
    if (!isFunctionComponent(SettingList)) return SettingList;
    return function PluginSettingList(props: object) {
      const list = SettingList(props);
      return registered && findDesignSystem()
        ? (addRow(list, title, onPress, after) ?? list)
        : list;
    };
  });
  return () => {
    registered = false;
    unwrap();
  };
}
