// What the plugin's screens are built from: loading what they show, telling of failures, and the parts
// several of them draw.
import type { App } from '../../app.ts';
import { isChangedMemory, isStaleHead } from '../../store/graph.ts';
import { crack, crackIcon } from '../../../../lib/crack.ts';
import { h, useEffect, useState } from '../../../../lib/react.ts';
import type { Node } from '../../../../lib/react.ts';
import { ScreenPage, useVisits } from '../../../../lib/screen.tsx';
import type { ScreenProps } from '../../../../lib/screen.tsx';
import { errorMessage } from '../../../../lib/util.ts';
import { UI_TITLE, CHANGED_NOTE } from '../words.ts';

const STALE_NOTE = '다른 화면에서 먼저 바뀌었습니다. 화면을 다시 열어 주세요.';

/**
 * A hook: what `load` resolves to, read when the component mounts, when one of `changes` does, and on
 * `reload`. Null until then, or `initial` when given.
 */
export function useLoaded<T>(
  load: () => Promise<T>,
  changes: ReadonlyArray<unknown> = [],
  initial: T | null = null,
): [value: T | null, reload: () => void] {
  const [value, setValue] = useState<T | null>(initial);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let shown = true;
    load().then(
      (loaded) => shown && setValue(loaded),
      (error: unknown) => shown && fail(error),
    );
    return () => {
      shown = false;
    };
  }, [turn, ...changes]);
  return [value, () => setTurn((count) => count + 1)];
}

export function fail(error: unknown): void {
  void crack().showDialog({
    title: UI_TITLE,
    description: isChangedMemory(error)
      ? CHANGED_NOTE
      : isStaleHead(error)
        ? STALE_NOTE
        : `저장소 오류: ${errorMessage(error)}`,
    primaryLabel: '확인',
  });
}

/** Runs what a press asks for, then `after`. A failure is shown and `after` does not run. */
export function act(action: () => Promise<unknown>, after?: () => void): void {
  action().then(after, fail);
}

/** A screen that passes its content how many times the screen has come back on top. */
export function Page(
  props: ScreenProps<unknown> & { title: string; content: (visits: number) => Node },
) {
  return (
    <ScreenPage title={props.title} navigation={props.navigation}>
      {props.content(useVisits(props.navigation))}
    </ScreenPage>
  );
}

export interface RoomParams {
  app: App;
  chatId: string;
}

export interface SharedParams {
  app: App;
  /** The room whose screens led here, if any, whose own state the page then shows too. */
  chatId?: string;
}

/** A full-width button, in red, for what cannot be undone. */
export function DestructiveButton(props: { label: string; onPress(): Promise<void> }) {
  const { Pressable, Typo } = crack();
  return (
    <Pressable
      height={36}
      rounded={6}
      ph={16}
      bg="brandForeground"
      border
      borderColor="destructive"
      items="center"
      justify="center"
      pressedEffect
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={() => void props.onPress()}
    >
      <Typo size="sm" weight="medium" fontColor="destructive" leading="none">
        {props.label}
      </Typo>
    </Pressable>
  );
}

/** What something the player asked for came to. */
export interface Outcome {
  text: string;
  ok: boolean;
}
export const RemoveIcon = crackIcon('trashStroke');
