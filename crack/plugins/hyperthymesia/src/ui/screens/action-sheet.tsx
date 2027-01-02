// The bottom sheet with the rarer things to do on a page.
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { crack, useInsets } from '../../../../lib/crack.ts';
import type { BottomSheet } from '../../../../lib/crack.ts';
import { Note } from '../../../../lib/kit.tsx';
import { h, useEffect, useRef } from '../../../../lib/react.ts';

/** A rarer thing to do on a page, behind the button of its header. */
export interface PageAction {
  label: string;
  desc?: string;
  /** Drawn in red, for what cannot be undone. */
  destructive?: boolean;
  onPress: () => void;
}

/** Crack's bottom sheet with the actions, open for as long as it is mounted. An action runs once the sheet has gone, so a dialog it shows is not under the sheet. */
export function ActionSheet(props: {
  sheet: BottomSheet;
  actions: ReadonlyArray<PageAction>;
  onClosed: () => void;
}) {
  const { Pressable, Typo, View } = crack();
  const { BottomSheetView, ThemedBottomSheetModal } = props.sheet;
  const insets = useInsets();
  const ref = useRef<BottomSheetModal | null>(null);
  const chosen = useRef<PageAction | null>(null);
  useEffect(() => {
    ref.current?.present();
  }, []);
  const close = (action: PageAction | null) => {
    chosen.current = action;
    ref.current?.dismiss();
  };
  const modalProps = {
    bottomInset: 0,
    enableDynamicSizing: true,
    enablePanDownToClose: true,
    onDismiss() {
      props.onClosed();
      chosen.current?.onPress();
    },
  };
  return (
    <ThemedBottomSheetModal ref={ref} modalProps={modalProps} onBackdropPress={() => close(null)}>
      <BottomSheetView>
        <View ph={20} pt={20} pb={insets.bottom + 12} gap={4}>
          {props.actions.map((action) => (
            <Pressable
              key={action.label}
              pv={12}
              gap={4}
              pressedEffect
              accessibilityRole="button"
              accessibilityLabel={action.label}
              onPress={() => close(action)}
            >
              <Typo
                size="sm"
                weight="medium"
                fontColor={action.destructive ? 'destructive' : undefined}
              >
                {action.label}
              </Typo>
              {action.desc ? <Note text={action.desc} /> : null}
            </Pressable>
          ))}
        </View>
      </BottomSheetView>
    </ThemedBottomSheetModal>
  );
}
