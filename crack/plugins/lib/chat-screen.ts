// What a plugin needs to add to a chat's own screens: the chat whose screen is showing, and Crack's
// components for a chat's settings screen, which load with that screen.
import { type Component, useEffect, useState } from './react.ts';
import { isRecord } from './util.ts';

/** Which of Crack's two chat products a chat belongs to. They have separate message APIs. */
export type ChatKind = 'episode' | 'character';

export interface ScreenChat {
  chatId: string;
  kind: ChatKind;
}

/** The title of the first section in every chat settings screen (Crack 2.2.12). Plugins put their rows above it. */
export const CHAT_SETTINGS_FIRST_TITLE = '채팅방 설정';

/** The props of a section title of a chat's settings screen (ChatRoomSettingTitle). */
export interface ChatSettingTitleProps {
  title: string;
}

/** The props of a row of a chat's settings screen (ChatRoomSettingItemMenu). An "arrow" row leads somewhere. */
export interface ChatSettingItemProps {
  title: string;
  type: 'arrow';
  onPress(): void;
}

function hasExport<Name extends string, Value>(
  exports: unknown,
  name: Name,
): exports is Record<Name, Value> {
  return isRecord(exports) && exports[name] != null;
}

/** What Crack exports under `name` from a module that has loaded, or undefined. `Value` is what Crack 2.2.12 exports there. */
export function crackExport<Value>(name: string): Value | undefined {
  const [exports] = palace.modules.lookupModule(palace.modules.withProps(name));
  return hasExport<string, Value>(exports, name) ? exports[name] : undefined;
}

/**
 * A hook: the component Crack exports under `name`, or undefined until its module has loaded.
 * Crack loads a module when a component that uses it first renders, which for the component being
 * wrapped is after the wrapper's first render. So this looks again once that render is done.
 */
export function useCrackComponent<Props>(name: string): Component<Props> | undefined {
  const [, setChecked] = useState(false);
  const component = crackExport<Component<Props>>(name);
  useEffect(() => {
    if (!component && crackExport(name)) setChecked(true);
  }, []);
  return component;
}

/** Crack's hook for the current screen's route, found when a chat's screen first renders. */
let useRootRoute: (() => unknown) | null | undefined;

/** A hook: the route of the screen that is showing, or null when Crack's hook for it cannot be found. */
export function useScreenRoute(): unknown {
  if (useRootRoute === undefined) useRootRoute = crackExport<() => unknown>('useRootRoute') || null;
  return useRootRoute ? useRootRoute() : null;
}

/** A hook: the ID of the chat whose screen is showing, or null on a screen that is not a chat's. */
export function useChatIdOfScreen(): string | null {
  const route = useScreenRoute();
  const params = isRecord(route) ? route.params : null;
  return isRecord(params) && typeof params.chatId === 'string' && params.chatId
    ? params.chatId
    : null;
}

/** A hook: the chat whose settings screen, or own screen, is showing, with its kind, or null on any other screen. */
export function useChatOfSettingsScreen(): ScreenChat | null {
  const route = useScreenRoute();
  const params = isRecord(route) ? route.params : null;
  if (!isRecord(params) || typeof params.chatId !== 'string' || !params.chatId) return null;
  // An episode chat's screen gets the story's character with the chat; a character chat's only an ID.
  return {
    chatId: params.chatId,
    kind: params.characterInfo || params.baseSetId ? 'episode' : 'character',
  };
}
