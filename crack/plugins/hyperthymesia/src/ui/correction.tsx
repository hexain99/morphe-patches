// The pill under a reply that contradicts memories or was corrected to agree with them, and the
// bottom sheet it opens: each change in its sentence next to the memory behind it, to accept or
// refuse one by one, or, once the reply is corrected, to compare and put the original back. Closing
// the sheet any other way than with its buttons decides nothing, so the pill stays.
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import type { App } from '../app.ts';
import type { Finding } from '../check/continuity.ts';
import { place } from '../check/passages.ts';
import type { Change, Placed } from '../check/passages.ts';
import { CHANGED } from '../deliver/corrector.ts';
import type { Correction } from '../store/corrections.ts';
import {
  crack,
  findBottomSheet,
  showToast,
  useInsets,
  useThemeColors,
} from '../../../lib/crack.ts';
import { h, native, useEffect, useRef, useState } from '../../../lib/react.ts';
import type { Node } from '../../../lib/react.ts';
import { errorMessage, toggled } from '../../../lib/util.ts';

const PROPOSAL_TITLE = '기억에 맞게 고치기';
const CORRECTED_TITLE = '고친 내용';
const RESTORE_LABEL = '원본으로 되돌리기';

const report = (error: unknown) => showToast(errorMessage(error), 'error');

/** What the reply says around a passage, as far as its sentence goes, without the marks that close the sentence before. */
function around(reply: string, { at, from }: Placed): { before: string; after: string } {
  return {
    before: /[^.!?。…\n]*$/.exec(reply.slice(0, at))?.[0].replace(/^["'”’」』)\]*]*\s+/, '') ?? '',
    after: /^[^.!?。…\n]*[.!?。…]*/.exec(reply.slice(at + from.length))?.[0] ?? '',
  };
}

/** One change in its sentence, with its memory, and with `onPress` a checkbox that says whether the reply gets it. */
function ChangeCard(props: {
  reply: string;
  change: Placed;
  refused?: boolean;
  onPress?: () => void;
}) {
  const { CheckboxButton, Pressable, Typo, View } = crack();
  const { destructive, green } = useThemeColors();
  const { change, refused, onPress } = props;
  const { from, to, title, statement } = change;
  const { before, after } = around(props.reply, change);
  // The theme's red and green are six hex digits, which take two more for their opacity.
  const content = (
    <View flex gap={6}>
      <Typo size="sm">
        {before}
        <Typo
          size="sm"
          fontColor={refused ? undefined : 'lineGray1'}
          style={
            refused
              ? { textDecorationLine: 'underline' }
              : {
                  textDecorationLine: 'line-through',
                  backgroundColor: destructive && `${destructive}24`,
                }
          }
        >
          {from}
        </Typo>
        {to && !refused ? ' ' : null}
        {to && !refused ? (
          <Typo size="sm" weight="semibold" style={{ backgroundColor: green && `${green}38` }}>
            {to}
          </Typo>
        ) : null}
        {after}
      </Typo>
      <Typo size="xs" fontColor="mutedForeground">
        {`기억 · ${title}: ${statement}`}
      </Typo>
    </View>
  );
  if (!onPress) {
    return (
      <View row gap={10} p={12} border rounded={12}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      row
      gap={10}
      p={12}
      border
      rounded={12}
      pressedEffect
      accessibilityRole="checkbox"
      accessibilityState={{ checked: !refused }}
      accessibilityLabel={`원본: ${from.trim()}, 고친 글: ${to.trim() || '없음'}, 기억: ${title}`}
      onPress={onPress}
    >
      {CheckboxButton ? (
        <View pt={3}>
          <CheckboxButton checked={!refused} />
        </View>
      ) : null}
      {content}
    </Pressable>
  );
}

interface SheetButton {
  label: string;
  disabled?: boolean;
  run?: () => void;
}

/** A sheet with a title, a list that scrolls, and two buttons, or the same in place in a Crack without sheets. */
function Sheet(props: {
  title: string;
  children?: Node;
  onClose: () => void;
  /** The button that keeps the reply as it is, and the one that changes it. Both close the sheet first. */
  buttons: readonly [SheetButton, SheetButton];
}) {
  const { Button, Typo, View } = crack();
  const sheet = findBottomSheet();
  const ref = useRef<BottomSheetModal | null>(null);
  const { bottom } = useInsets();
  useEffect(() => {
    native().Keyboard.dismiss();
    ref.current?.present();
  }, []);
  const close = () => (ref.current ? ref.current.dismiss() : props.onClose());
  const header = (
    <View ph={20} pt={20} pb={12}>
      <Typo size="lg" weight="semibold" accessibilityRole="header">
        {props.title}
      </Typo>
    </View>
  );
  const list = (
    <View gap={10} ph={20} pb={12}>
      {props.children}
    </View>
  );
  const footer = (
    <View row gap={12} ph={16} pt={12} pb={bottom + 18}>
      {props.buttons.map(({ label, disabled, run }, index) => (
        <Button
          key={index}
          flex={1}
          size="large"
          variant={index ? undefined : 'secondary'}
          label={label}
          disabled={disabled}
          onPress={() => {
            close();
            run?.();
          }}
        />
      ))}
    </View>
  );
  if (!sheet) {
    return (
      <View width="100%">
        {header}
        {list}
        {footer}
      </View>
    );
  }
  const { ThemedBottomSheetModal, BottomSheetScrollView } = sheet;
  return (
    <ThemedBottomSheetModal
      ref={ref}
      onBackdropPress={close}
      modalProps={{
        bottomInset: 0,
        enableDynamicSizing: false,
        snapPoints: ['75%'],
        enablePanDownToClose: true,
        onDismiss: props.onClose,
      }}
    >
      <View flex>
        {header}
        <BottomSheetScrollView style={{ flex: 1 }}>{list}</BottomSheetScrollView>
        {footer}
      </View>
    </ThemedBottomSheetModal>
  );
}

const NONE: ReadonlySet<number> = new Set();

/** The changes a text model proposes for a reply. */
export function ProposalSheet(props: {
  app: App;
  chatId: string;
  finding: Finding;
  changes: ReadonlyArray<Change>;
  onClose: () => void;
}) {
  const { app, chatId, finding, changes } = props;
  const { messageId, reply } = finding;
  const [refused, setRefused] = useState(NONE);
  const placed = place(reply, changes) ?? [];
  const accepted = changes.length - refused.size;
  const apply = () => {
    // The chat may have moved on under the sheet.
    if (app.continuity?.finding(chatId) !== finding) {
      return showToast(CHANGED, 'error');
    }
    app.corrector
      ?.apply(
        chatId,
        messageId,
        reply,
        changes.filter((_, index) => !refused.has(index)),
      )
      .then(() => app.continuity?.dismiss(chatId, finding))
      .catch(report);
  };
  return (
    <Sheet
      title={PROPOSAL_TITLE}
      onClose={props.onClose}
      buttons={[
        { label: '원본 유지', run: () => app.continuity?.dismiss(chatId, finding) },
        { label: `${accepted}곳 반영`, disabled: !accepted, run: apply },
      ]}
    >
      {placed.map((change, index) => (
        <ChangeCard
          key={index}
          reply={reply}
          change={change}
          refused={refused.has(index)}
          onPress={() => setRefused(toggled(refused, index))}
        />
      ))}
    </Sheet>
  );
}

/** What a corrected reply was changed in, with the way back. */
export function CorrectedSheet(props: {
  app: App;
  chatId: string;
  messageId: string;
  correction: Correction;
  onClose: () => void;
}) {
  const { app, chatId, messageId, correction } = props;
  const { original, changes } = correction;
  const restore = () => {
    app.corrector
      ?.restore(chatId, messageId, () =>
        showToast('보낸 메시지의 답변이 시작되면 원본으로 되돌립니다', 'info'),
      )
      .then(() => showToast('원본으로 되돌렸습니다', 'ok'))
      .catch(report);
  };
  return (
    <Sheet
      title={CORRECTED_TITLE}
      onClose={props.onClose}
      buttons={[{ label: '닫기' }, { label: RESTORE_LABEL, run: restore }]}
    >
      {(place(original, changes) ?? []).map((change, index) => (
        <ChangeCard key={index} reply={original} change={change} />
      ))}
    </Sheet>
  );
}
