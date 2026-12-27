// The plugin's screens. The one Crack's settings open holds what every chat shares. The one a story
// chat's settings open holds what that chat has of its own, what its summary is doing, and the draft
// to look over. The popup where the player picks long-term memories for the next message opens from
// there and from the brain button under a story chat's input.
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { master as brain } from '@master/icons/data/native/24/sharp/brain';
import { SETTINGS_PLACE, SETTINGS_TITLE } from '../../ai/src/api.ts';
import type { Ai } from '../../ai/src/api.ts';
import { REPLY_LIMIT } from '../../chat/src/api.ts';
import type { Chat, Room } from '../../chat/src/api.ts';
import {
  MEMORY_SECTION_TITLE,
  registerChatSettingRow,
  useChatOfSettingsScreen,
  withInputButton,
} from '../../lib/chat-screen.ts';
import {
  crack,
  crackIcon,
  findBottomSheet,
  findDesignSystem,
  masterIcon,
  showToast,
  useInsets,
  useSheetFocus,
} from '../../lib/crack.ts';
import type { BottomSheet } from '../../lib/crack.ts';
import {
  ButtonRow,
  InputButton,
  LinkRow,
  Note,
  NumberRow,
  Section,
  SectionTitle,
  SelectRow,
  TextRow,
} from '../../lib/kit.tsx';
import type { Option } from '../../lib/kit.tsx';
import {
  Fragment,
  h,
  native,
  useEffect,
  useRef,
  useState,
  useStored,
  useSyncExternalStore,
  wrapFunction,
} from '../../lib/react.ts';
import type { Node } from '../../lib/react.ts';
import { defineScreen, ScreenPage } from '../../lib/screen.tsx';
import type { Navigation } from '../../lib/screen.tsx';
import { registerSettingRow } from '../../lib/setting-list.ts';
import type { SettingsStore } from '../../lib/settings.ts';
import { nativeUserFiles } from '../../lib/user-files.ts';
import { errorMessage, fileStamp, formatCount, toggled } from '../../lib/util.ts';
import type { Carrier } from './carrier.ts';
import { PickIcon } from './icon.ts';
import { DEFAULT_RULE, writeMemories } from './notes.ts';
import type { Memory } from './notes.ts';
import { INSTRUCTIONS } from './prompts.ts';
import {
  hasOwn,
  LIMITS,
  MESSAGE_LIMIT,
  ownOf,
  PLUGIN,
  problemOf,
  readSettings,
  roomOf,
  withRoom,
  writerChoice,
} from './settings.ts';
import type { Mode, Own, Settings } from './settings.ts';
import { BODY_LIMITS, CARD_NAMES, problemsOf, TITLE_LIMIT } from './summary.ts';
import type { Card } from './summary.ts';
import type { Backup, Summarizer } from './summarizer.ts';

const ROW_TITLE = `${PLUGIN.name} 설정`;
const PICK_TITLE = '수동 삽입';
const SEARCH = '제목과 내용 검색';
const RowIcon = masterIcon(brain);
const PickedIcon = crackIcon('checkStroke');

const MODES: Array<Option<Mode>> = [
  ['감지만', 'watch'],
  ['자동 초안', 'draft'],
  ['자동 교체', 'apply'],
];
/** How many memories the list grows by. */
const SHOWN = 30;

export interface UiDeps {
  ai: Ai;
  chat: Chat;
  carrier: Carrier;
  summarizer: Summarizer;
  settings: SettingsStore<Settings>;
}

/** A long text the player can replace, empty for the default. */
function InstructionsRow(props: {
  label: string;
  value: string;
  standard: string;
  onChange: (value: string) => void;
}) {
  const { Button } = crack();
  return [
    <TextRow
      key="text"
      label={props.label}
      multiline
      value={props.value}
      placeholder="비워 두면 기본 지침을 씁니다."
      onChange={props.onChange}
    />,
    <ButtonRow key="buttons">
      <Button
        label={props.value ? '기본 지침으로 되돌리기' : '기본 지침 불러와 고치기'}
        variant="outline"
        size="default"
        onPress={() => props.onChange(props.value ? '' : props.standard)}
      />
    </ButtonRow>,
  ];
}

/** The settings a chat can have of its own, for every chat or for one. */
function OwnSections(props: {
  settings: Settings;
  own: Own;
  onChange: (change: Partial<Own>) => void;
}) {
  const { Switch } = crack();
  const { own, onChange } = props;
  const problem = own.armed ? problemOf(own, props.settings) : null;
  return [
    <Section key="recall" title="자동 주입">
      <Switch
        label="장기 기억 자동 주입"
        description="보내는 메시지와 최근 대화에 나온 말로 관련 있는 장기 기억을 찾아 크랙 서버의 직전 답변 뒤에 붙이고, 답변이 시작되면 지웁니다."
        value={own.armed}
        onValueChange={(armed) => onChange({ armed })}
      />
      <NumberRow
        label="한 번에 넣을 기억 수"
        value={own.limit}
        {...LIMITS.limit}
        onChange={(limit) => onChange({ limit })}
      />
      <NumberRow
        label="함께 살필 최근 메시지 수"
        value={own.recent}
        {...LIMITS.recent}
        onChange={(recent) => onChange({ recent })}
      />
      <NumberRow
        label="추가 분량 상한 (자)"
        value={own.budget}
        {...LIMITS.budget}
        onChange={(budget) => onChange({ budget })}
      />
      <Note
        text={`직전 답변의 원문과 위키 인덱스가 넣은 내용을 합쳐 ${formatCount(REPLY_LIMIT)}자까지 들어갑니다. 자리가 모자라면 들어가는 기억만 붙입니다.`}
      />
      <InstructionsRow
        label="자동 주입 지침"
        value={own.rule}
        standard={DEFAULT_RULE}
        onChange={(rule) => onChange({ rule })}
      />
      {problem ? <Note text={problem} tone="error" /> : null}
    </Section>,
    <Section key="summary" title="API 요약">
      <SelectRow
        label="크랙이 요약했을 때"
        desc="자동 초안은 단기 기억·관계도·목표를 다시 써 검토를 기다리고, 자동 교체는 검사를 통과하면 바로 바꿉니다. 둘 다 크랙이 요약할 때마다 요약 모델을 한두 번 부릅니다."
        value={own.mode}
        options={MODES}
        onChange={(mode) => onChange({ mode })}
      />
      <InstructionsRow
        label="API 요약 지침"
        value={own.instructions}
        standard={INSTRUCTIONS}
        onChange={(instructions) => onChange({ instructions })}
      />
    </Section>,
  ];
}

const useSettings = ({ settings }: UiDeps) =>
  useSyncExternalStore(settings.subscribe, settings.get);

function SharedScreen(props: { deps: UiDeps; navigation: Navigation }) {
  const { Switch } = crack();
  const { ai } = props.deps;
  const settings = useSettings(props.deps);
  const edit = (change: Partial<Settings>) =>
    props.deps.settings.change((current) => readSettings({ ...current, ...change }));
  return (
    <ScreenPage title={PLUGIN.name} navigation={props.navigation}>
      <Section>
        <Note text="모든 스토리 채팅의 기본값입니다. 채팅방 설정에서 바꾼 값은 그 채팅방에서 우선합니다." />
      </Section>
      <OwnSections settings={settings} own={settings} onChange={edit} />
      <Section title="요약 모델">
        <ai.AiModelPicker
          operation="generate"
          selection={{
            connection: writerChoice(settings),
            model: settings.model,
            reasoning: settings.reasoning,
            reasoningBudget: settings.reasoningBudget,
          }}
          labels={{ connection: '요약할 연결', model: '모델', defaultModel: '기본 모델' }}
          onChange={(selection, connection) =>
            edit({
              ...(selection.connection.kind === 'explicit' && connection
                ? { provider: connection.provider, credential: connection.id }
                : null),
              model: selection.model,
              reasoning: selection.reasoning,
              reasoningBudget: selection.reasoningBudget,
            })
          }
        />
        <Note text={`API 키 등 연결 정보는 ${SETTINGS_PLACE}에서 등록합니다.`} />
      </Section>
      <Section title="기억을 적는 형식">
        <TextRow label="앞 문구" value={settings.prefix} onChange={(prefix) => edit({ prefix })} />
        <TextRow label="뒤 문구" value={settings.suffix} onChange={(suffix) => edit({ suffix })} />
        <Switch
          label="제목 포함"
          value={settings.includeTitle}
          onValueChange={(includeTitle) => edit({ includeTitle })}
        />
        <Switch
          label="줄바꿈 제거"
          value={settings.flatten}
          onValueChange={(flatten) => edit({ flatten })}
        />
        <Note
          text={writeMemories(
            [{ id: '', title: '등대의 약속', summary: '하린과 등대를 고침.\n불을 켜기로 함.' }],
            settings,
          )}
        />
      </Section>
    </ScreenPage>
  );
}

function CountRow(props: { disabled: boolean; onSet: (count: number) => void }) {
  const { Button } = crack();
  const [count, setCount] = useState(15);
  return [
    <NumberRow
      key="count"
      label="다음에 요약할 턴 수"
      value={count}
      min={1}
      max={999}
      onChange={setCount}
    />,
    <ButtonRow key="buttons">
      <Button
        label="이 턴 수로 지정"
        variant="outline"
        size="default"
        disabled={props.disabled}
        onPress={() => props.onSet(count)}
      />
      <Button
        label="지금부터 새로 세기"
        variant="outline"
        size="default"
        disabled={props.disabled}
        onPress={() => props.onSet(0)}
      />
    </ButtonRow>,
  ];
}

function CardEditor(props: { card: Card; onChange: (after: Card['after']) => void }) {
  const { View } = crack();
  const { card, onChange } = props;
  const label = `${CARD_NAMES[card.type]} ${card.key.toUpperCase()}`;
  const titled = card.type !== 'goal';
  const problems = problemsOf(card);
  const { title, summary } = card.after;
  return (
    <View gap={8}>
      {titled ? (
        <TextRow
          label={`${label} 제목`}
          value={title}
          onChange={(next) => onChange({ title: next.trim(), summary })}
        />
      ) : null}
      <TextRow
        label={`${label} 본문`}
        multiline
        value={summary}
        onChange={(next) => onChange({ title, summary: next.trim() })}
      />
      <Note
        text={[
          ...problems,
          `${titled ? `제목 ${title.length}/${TITLE_LIMIT} · ` : ''}본문 ${summary.length}/${BODY_LIMITS[card.type]}`,
        ].join('\n')}
        tone={problems.length ? 'error' : undefined}
      />
      <Note
        text={`교체 전 원문: ${card.before.title ? `${card.before.title}\n` : ''}${card.before.summary}`}
      />
    </View>
  );
}

const PHASES: Record<Backup['phase'], string> = {
  pending: '저장이 중단됨',
  complete: '교체함',
  restored: '원복함',
};

async function saveBackup(chatId: string, backup: Backup) {
  try {
    const place = await nativeUserFiles().saveText(
      `re-member-${fileStamp(new Date(backup.at))}.json`,
      JSON.stringify({ chatId, ...backup }, null, 2),
      'application/json',
    );
    showToast(`${place}에 저장했습니다.`, 'ok');
  } catch (error) {
    showToast(`백업을 저장하지 못했습니다 — ${errorMessage(error)}`, 'error');
  }
}

function SummarySections(props: { deps: UiDeps; room: Room }) {
  const { Button } = crack();
  const { summarizer } = props.deps;
  const { room } = props;
  const { chatId } = room;
  const { status, busy, draft, backup } = useStored(summarizer, () => summarizer.state(chatId));
  useEffect(() => void summarizer.open(chatId), [chatId]);
  const idle = busy === null;
  return [
    <Section key="status" title="요약 상태">
      <Note
        text={status ? [status.title, status.detail].filter(Boolean).join('\n') : '알림 대기 중'}
        tone={status && status.tone !== 'plain' ? status.tone : undefined}
      />
      <ButtonRow>
        <Button
          label="감지 점검"
          variant="outline"
          size="default"
          disabled={!idle}
          onPress={() => void summarizer.check(room)}
        />
        <Button
          label="1회 초안"
          size="default"
          disabled={!idle}
          loading={busy === 'writing'}
          onPress={() => void summarizer.draft(room)}
        />
        {busy === 'reading' || busy === 'writing' ? (
          <Button
            label="중단"
            variant="outline"
            size="default"
            onPress={() => summarizer.stop(chatId)}
          />
        ) : null}
      </ButtonRow>
      <Note text="크랙이 요약한 뒤 다음 메시지를 보내기 전까지만 크래커 없이 바꿀 수 있어, 그때가 아니면 쓰지 않습니다. 저장하는 동안 보낸 메시지는 저장이 끝난 뒤 나갑니다." />
    </Section>,
    draft ? (
      <Section key="draft" title="검토할 초안">
        {draft.cards.map((card) => (
          <CardEditor
            key={card.key}
            card={card}
            onChange={(after) => summarizer.edit(chatId, card.key, after)}
          />
        ))}
        <ButtonRow>
          <Button
            label="이 내용으로 교체"
            size="default"
            disabled={!idle || draft.cards.some((card) => problemsOf(card).length > 0)}
            onPress={() => void summarizer.apply(room)}
          />
        </ButtonRow>
      </Section>
    ) : null,
    <Section key="range" title="요약 범위">
      <CountRow disabled={!idle} onSet={(count) => void summarizer.setCount(room, count)} />
      <Note text="최근 5턴은 언제나 다음 요약으로 미룹니다. 범위를 바꾸면 검토 중인 초안은 사라집니다." />
    </Section>,
    backup ? (
      <Section key="backup" title="교체 전 백업">
        <Note
          text={`${new Date(backup.at).toLocaleString()} · 카드 ${backup.cards.length}개 · ${PHASES[backup.phase]}`}
          tone={backup.phase === 'pending' ? 'error' : undefined}
        />
        <ButtonRow>
          <Button
            label="원복"
            variant="outline"
            size="default"
            disabled={!idle || backup.phase === 'restored'}
            onPress={() => void summarizer.restore(room)}
          />
          <Button
            label="백업 파일 저장"
            variant="outline"
            size="default"
            onPress={() => void saveBackup(chatId, backup)}
          />
        </ButtonRow>
      </Section>
    ) : null,
  ];
}

function RoomScreen(props: { deps: UiDeps; chatId: string; navigation: Navigation }) {
  const { Button } = crack();
  const { deps, chatId } = props;
  const settings = useSettings(deps);
  const own = ownOf(settings, chatId);
  const { storyTime } = roomOf(settings, chatId);
  const shelf = useStored(deps.carrier, () => deps.carrier.shelf(chatId));
  const picker = usePicker(deps, chatId);
  const change = (next: Parameters<typeof withRoom>[2]) =>
    deps.settings.change((current) => withRoom(current, chatId, next));
  // Turning recalling on reads what it needs before the next message.
  useEffect(() => deps.carrier.follow(chatId), [chatId, own.armed, own.recent]);
  const room: Room = { chatId, kind: 'episode' };
  return (
    <ScreenPage title={ROW_TITLE} navigation={props.navigation}>
      <Section>
        <LinkRow
          label={PICK_TITLE}
          desc={
            shelf.picked.size
              ? `${shelf.picked.size}개 선택`
              : '다음 메시지에 붙일 기억을 고릅니다.'
          }
          onPress={picker.open}
        />
        {picker.popup}
        {deps.chat.enabled(PLUGIN.id, room) ? null : (
          <Note
            text="이 채팅의 '붙일 내용과 순서'에서 RE-Member가 꺼져 있어 아무 기억도 붙지 않습니다."
            tone="error"
          />
        )}
      </Section>
      <SummarySections deps={deps} room={room} />
      <OwnSections settings={settings} own={own} onChange={change} />
      <Section title="이 채팅방">
        <TextRow
          label="작품 속 시점"
          desc="대화에 날짜가 없을 때 요약 모델이 참고합니다."
          placeholder="예: 0925.05.03 아침"
          value={storyTime}
          onChange={(next) => change({ storyTime: next })}
        />
        {hasOwn(settings, chatId) ? (
          <ButtonRow>
            <Button
              label="전체 기본값 따르기"
              variant="outline"
              size="default"
              onPress={() =>
                deps.settings.change((current) => {
                  const rooms = { ...current.rooms };
                  delete rooms[chatId];
                  return storyTime
                    ? withRoom({ ...current, rooms }, chatId, { storyTime })
                    : { ...current, rooms };
                })
              }
            />
          </ButtonRow>
        ) : (
          <Note text="전체 기본값을 따르고 있습니다." />
        )}
      </Section>
    </ScreenPage>
  );
}

const normal = (text: string) => text.normalize('NFKC').toLowerCase().trim();

/** The memories a search finds, those it finds in the title first. */
function searched(memories: ReadonlyArray<Memory>, query: string): ReadonlyArray<Memory> {
  const sought = normal(query);
  if (!sought) {
    return memories;
  }
  const inTitle = memories.filter(({ title }) => normal(title).includes(sought));
  return [
    ...inTitle,
    ...memories.filter(
      (memory) => !inTitle.includes(memory) && normal(memory.summary).includes(sought),
    ),
  ];
}

function MemoryRow(props: { memory: Memory; picked: boolean; onPress: () => void }) {
  const { Pressable, ThemedIcon, Typo, View } = crack();
  const { memory, picked } = props;
  const title = memory.title || '제목 없음';
  return (
    <Pressable
      row
      items="start"
      gap={8}
      border
      borderColor={picked ? 'primary' : 'border'}
      rounded={8}
      ph={12}
      pv={10}
      pressedEffect
      accessibilityRole="checkbox"
      accessibilityLabel={title}
      accessibilityState={{ checked: picked }}
      onPress={props.onPress}
    >
      <View flex gap={4}>
        <Typo size="sm" weight="medium">
          {title}
        </Typo>
        <Typo size="xs" fontColor="mutedForeground" numberOfLines={picked ? undefined : 2}>
          {memory.summary || '(내용 없음)'}
        </Typo>
      </View>
      {picked ? <ThemedIcon icon={PickedIcon} size={20} /> : null}
    </Pressable>
  );
}

/** What the popup holds: the search and the count over the memories, which scroll, and a button that closes it. */
function PickerContent(props: {
  deps: UiDeps;
  chatId: string;
  sheet: BottomSheet;
  onDone: () => void;
}) {
  const { Button, InputBar, Typo, View } = crack();
  const { deps, chatId, sheet } = props;
  const { BottomSheetScrollView } = sheet;
  const { carrier } = deps;
  const settings = useSettings(deps);
  const insets = useInsets();
  const focusProps = useSheetFocus(sheet);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(SHOWN);
  const { index, loading, problem, picked } = useStored(carrier, () => carrier.shelf(chatId));
  useEffect(() => void carrier.refresh(chatId), [chatId]);
  const memories = index?.memories ?? [];
  const found = searched(memories, query);
  const written = picked.size ? writeMemories(carrier.pickedOf(chatId), settings) : '';
  const over = written.length > MESSAGE_LIMIT;
  const state = loading && !index ? '장기 기억을 읽고 있습니다.' : problem;
  return (
    <View flex>
      <View ph={20} pt={28} pb={12} gap={12}>
        <Typo accessibilityRole="header" size="lg" weight="semibold" leading="none">
          {PICK_TITLE}
        </Typo>
        <InputBar
          {...focusProps}
          accessibilityLabel={SEARCH}
          placeholder={SEARCH}
          value={query}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(next) => {
            setQuery(next);
            setShown(SHOWN);
          }}
        />
        <Note
          text={`${query.trim() ? '검색 결과' : '전체'} ${formatCount(found.length)}개 · ${picked.size}개 선택 · ${formatCount(written.length)}자`}
          tone={over ? 'error' : undefined}
        />
        {over ? (
          <Note text="한 메시지에 다 들어가지 않습니다. 선택을 줄여 주세요." tone="error" />
        ) : null}
        <ButtonRow>
          <Button
            label="전체 선택"
            variant="outline"
            size="default"
            disabled={found.every(({ id }) => picked.has(id))}
            onPress={() => carrier.pick(chatId, new Set([...picked, ...found.map(({ id }) => id)]))}
          />
          <Button
            label="선택 해제"
            variant="outline"
            size="default"
            disabled={!picked.size}
            onPress={() => carrier.pick(chatId, new Set())}
          />
          <Button
            label="새로고침"
            variant="outline"
            size="default"
            loading={loading}
            onPress={() => void carrier.refresh(chatId)}
          />
        </ButtonRow>
      </View>
      <BottomSheetScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
        <View ph={20} pb={12} gap={8}>
          {state ? <Note text={state} tone={loading ? undefined : 'error'} /> : null}
          {index && !found.length ? (
            <Note
              text={
                memories.length
                  ? '일치하는 기억이 없습니다.'
                  : '이 방에 저장된 장기 기억이 없습니다.'
              }
            />
          ) : null}
          {found.slice(0, shown).map((memory) => (
            <MemoryRow
              key={memory.id}
              memory={memory}
              picked={picked.has(memory.id)}
              onPress={() => carrier.pick(chatId, toggled(picked, memory.id))}
            />
          ))}
          {found.length > shown ? (
            <Button
              label="더 보기"
              variant="outline"
              size="default"
              onPress={() => setShown(shown + SHOWN)}
            />
          ) : null}
          {written ? (
            <View pt={12} gap={8}>
              <SectionTitle text="다음 메시지에 붙을 내용" />
              <Note text={written} />
            </View>
          ) : null}
        </View>
      </BottomSheetScrollView>
      <View ph={20} pt={12} pb={insets.bottom + 12}>
        <Button label="완료" size="large" onPress={props.onDone} />
      </View>
    </View>
  );
}

/** Crack's bottom sheet with the chat's memories, open for as long as it is mounted. */
function PickerPopup(props: {
  deps: UiDeps;
  chatId: string;
  sheet: BottomSheet;
  onClosed: () => void;
}) {
  const { ThemedBottomSheetModal } = props.sheet;
  const ref = useRef<BottomSheetModal | null>(null);
  useEffect(() => {
    native().Keyboard.dismiss();
    ref.current?.present();
  }, []);
  const close = () => {
    native().Keyboard.dismiss();
    ref.current?.dismiss();
  };
  const modalProps = {
    // To the screen's edge, under the navigation bar, with the content padded clear of it.
    bottomInset: 0,
    // The keyboard pushes the sheet up as far as the status bar. The safe area's top is no good for
    // this: in the chat input it grows with the chips above it, and would move the open sheet.
    topInset: native().StatusBar.currentHeight || 0,
    // Searching changes how much there is to list, which must not move the search box.
    enableDynamicSizing: false,
    snapPoints: ['75%'],
    enablePanDownToClose: true,
    keyboardBehavior: 'interactive' as const,
    keyboardBlurBehavior: 'restore' as const,
    onDismiss: props.onClosed,
  };
  return (
    <ThemedBottomSheetModal ref={ref} modalProps={modalProps} onBackdropPress={close}>
      <PickerContent deps={props.deps} chatId={props.chatId} sheet={props.sheet} onDone={close} />
    </ThemedBottomSheetModal>
  );
}

/** A hook: opens the popup of the chat's memories, which shows above every screen wherever `popup` is rendered. */
function usePicker(deps: UiDeps, chatId: string): { open: () => void; popup: Node } {
  const [sheet, setSheet] = useState<BottomSheet | null>(null);
  return {
    open() {
      const found = findBottomSheet();
      if (found) {
        setSheet(found);
      } else {
        showToast(`이 버전의 크랙에서는 ${PICK_TITLE} 창을 열 수 없습니다.`, 'error');
      }
    },
    popup: sheet ? (
      <PickerPopup deps={deps} chatId={chatId} sheet={sheet} onClosed={() => setSheet(null)} />
    ) : null,
  };
}

/** Opens the chat's memories, and is filled while some are picked for the next message. */
function PickButton(props: { deps: UiDeps; chatId: string }) {
  const { ThemedIcon } = crack();
  const { deps, chatId } = props;
  const { carrier } = deps;
  const picker = usePicker(deps, chatId);
  const picked = useStored(carrier, () => carrier.shelf(chatId).picked.size > 0);
  return (
    <Fragment>
      <InputButton label={PICK_TITLE} active={picked} onPress={picker.open}>
        <ThemedIcon icon={PickIcon} size={16} color="lineGray1" />
      </InputButton>
      {picker.popup}
    </Fragment>
  );
}

/** The props of ChatInput the wrapper reads. Crack passes more, which the wrapper passes on. */
interface ChatInputProps {
  isProhibited?: boolean;
  ExpandedArea?: Node;
}

/** Puts the button after the shortcuts button of a story chat, which is gone while a message is edited. */
function installPickButton(deps: () => UiDeps): () => void {
  return wrapFunction<ChatInputProps>('ChatInput', (ChatInput) => {
    const resetTrigger = 'ResetTrigger' in ChatInput ? ChatInput.ResetTrigger : undefined;
    function ReMemberChatInput(props: ChatInputProps) {
      const chat = useChatOfSettingsScreen();
      if (
        chat?.kind !== 'episode' ||
        props.isProhibited ||
        props.ExpandedArea === undefined ||
        !findDesignSystem()
      ) {
        return <ChatInput {...props} />;
      }
      const button = <PickButton key="re-member-pick" deps={deps()} chatId={chat.chatId} />;
      return (
        <ChatInput
          {...props}
          ExpandedArea={withInputButton(
            props.ExpandedArea,
            button,
            resetTrigger,
            'ShortcutPanelTriggerActionButton',
          )}
        />
      );
    }
    // Crack reads the parts from the export, so the replacement carries them too.
    return Object.assign(ReMemberChatInput, ChatInput);
  });
}

/**
 * Makes the plugin's screens, and the rows and the button that open them. `install` adds them to Crack and returns
 * the undo.
 */
export function createScreens(deps: () => UiDeps) {
  const shared = defineScreen('re-member/settings', (props) => (
    <SharedScreen deps={deps()} navigation={props.navigation} />
  ));
  const room = defineScreen<{ chatId: string }>('re-member/chat', (props) => (
    <RoomScreen deps={deps()} chatId={props.route.params.chatId} navigation={props.navigation} />
  ));
  return {
    openShared: () => shared.open(),
    openRoom: (chatId: string) => room.open({ chatId }),
    install(): () => void {
      const undo = [
        shared.register(),
        room.register(),
        installPickButton(deps),
        registerSettingRow(PLUGIN.name, () => shared.open(), SETTINGS_TITLE),
        registerChatSettingRow({
          section: MEMORY_SECTION_TITLE,
          title: ROW_TITLE,
          icon: RowIcon,
          shows: (chat) => chat.kind === 'episode',
          onPress: (chat) => room.open({ chatId: chat.chatId }),
        }),
      ];
      return () => undo.reverse().forEach((each) => each());
    },
  };
}
