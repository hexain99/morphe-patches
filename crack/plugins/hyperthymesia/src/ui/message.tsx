// What the plugin shows on a message the player sent with reminders: a row of pills inside the
// message's row, above its text, one per reminder, as the chips above the input named them. A story
// chat draws each row of its list with EpisodeChatMessage, which gets the row's messages, the
// versions of one turn, as `messageGroup` (module 8149). The novel layout then draws
// the row's parts in MessageWrapper, which puts a player's message between two dividers (module
// 8209) and is not told which message it draws, so the row hands its reminders down in a context.
// The bubble layout (module 8172) has no MessageWrapper: it draws the message in ChatBubble (module
// 8202), which reads the same context and gets the pills above the bubble, on the player's side.
// A story event's direction is a row of its own, after the row of the reply it follows: its
// `messageGroup` is the direction alone, the reply's versions come as `pairedAnswer`, and it is
// drawn by PlotDirectionMessage (module 8150), in neither MessageWrapper nor ChatBubble. So the
// reply's row is the one that holds its versions, and a direction's row gets no pill.
// The pills are read from what the plugin recorded for the chat that is open. A fork made in this app
// gets the records of the chat it was made from; the messages of one made elsewhere show none.
// Tapping a pill opens the dialog a chip in the composer opens, with what the message went out with.
//
// A reply that contradicts memories (check/continuity.ts) gets one pill under its text, or under its bubble, while the
// reply still reads as it was checked. It opens the sheet with the changes that would correct it
// (correction.tsx). A corrected reply gets a pill of its own, which opens what was changed and the way
// back, also after a restart. A row holds every reply to one message, and shows the pill of the one it draws.
// When no correction came, the pill opens a dialog with the sentences and the memories they contradict, which can be
// dismissed there. What was found is in memory only, so it is gone after a restart.
// In a chat whose messages are given reminders the dialog also repairs the reply: it rerolls it through Crack's
// own reroll, handleReroll of useEpisodeChatSocketAction (modules 8030 and 8151),
// and the reroll is given those memories besides what it recalls (deliver/delivery.ts). Crack
// drops a reroll asked for while it judges or enters a story event, without saying so; the memories
// then go with the next reroll.
//
// Under a row, in both layouts and outside what Crack draws of the message, a line each names the changes
// to the chat's memories that happened after it (room/timeline.ts), but for the learning runs. A line
// opens its step in the change history. A row with more than STEPS_SHOWN folds them into one line.
import type { App } from '../app.ts';
import type { Finding } from '../check/continuity.ts';
import { sameReply } from '../deliver/corrector.ts';
import { statement } from '../compose/recall.ts';
import type { LogItem } from '../store/changelog.ts';
import { labelOf } from '../store/delivery.ts';
import type { Reminder } from '../store/delivery.ts';
import { inspectSent } from './composer.tsx';
import { CorrectedSheet, ProposalSheet } from './correction.tsx';
import { MemoryCount } from './memory-count.tsx';
import { countsOf, headlineOf, onlyChangeOf } from './changelog-words.ts';
import { openChange } from './screens.ts';
import { crackHook, useChatIdOfScreen } from '../../../lib/chat-screen.ts';
import { crack, findDesignSystem, showToast } from '../../../lib/crack.ts';
import {
  createContext,
  ErrorBoundary,
  Fragment,
  h,
  wrapFunction,
  native,
  useContext,
  useEffect,
  useState,
  useStored,
} from '../../../lib/react.ts';
import type { Node } from '../../../lib/react.ts';
import type { StoryMessage } from '../../../lib/crack-chat.ts';
import { errorMessage } from '../../../lib/util.ts';

/** The props of EpisodeChatMessage the wrapper reads. Crack passes more, which the wrapper passes on. */
interface MessageRowProps {
  messageGroup: ReadonlyArray<StoryMessage>;
}

/** A reply of a row that contradicts memories or was corrected, and the pill that says so. */
interface ReplyPill {
  messageId: string;
  label: string;
  onPress: () => void;
}

const CONFLICTS_TITLE = '기억과 다른 곳';
const REPAIR_LABEL = '기억 붙여 다시 생성';
const NO_CORRECTION = '고친 문장을 만들지 못했습니다.';
const REPAIR_NOTE = `${NO_CORRECTION} 이 기억을 붙여 답변을 다시 생성할 수 있습니다.`;
/** Crack's limit of replies to one message, and what its reroll button says past it (modules 8165 and 8151). */
const REPLIES_PER_MESSAGE = 5;
const TOO_MANY_REPLIES = '리롤 횟수를 초과했습니다';

/** Crack's reroll, called as its reroll button calls it. */
type Reroll = (options: Record<string, boolean>) => void;

/** A hook: Crack's reroll of the story chat being drawn, or undefined when it cannot be found. */
function useReroll(): Reroll | undefined {
  const useSocketAction = crackHook<{ handleReroll: Reroll } | null>('useEpisodeChatSocketAction');
  return useSocketAction()?.handleReroll;
}

/**
 * Opens a finding no correction came for: the memories the reply contradicts, each with the sentence, when one is known, and a
 * way to dismiss them, and, in a chat whose messages are given reminders, to reroll the reply with the memories. `replies` counts the row's replies.
 */
function inspectConflicts(
  app: App,
  chatId: string,
  finding: Finding,
  reroll: Reroll | undefined,
  replies: number,
): void {
  const { Typo, View, showDialog } = crack();
  const repairs = reroll !== undefined && app.delivery.reminds(chatId);
  const part = (label: string, text: string) => (
    <View gap={4}>
      <Typo size="xs" fontColor="mutedForeground">
        {label}
      </Typo>
      <Typo size="sm">{text}</Typo>
    </View>
  );
  const children = (
    <View gap={20}>
      {finding.conflicts.map(({ entry, passage }) => (
        <View key={entry.nodeId} gap={12}>
          {passage ? part('답변의 문장', passage) : null}
          {part(`기억 · ${entry.title}`, statement(entry))}
          {part('출처', entry.source)}
        </View>
      ))}
    </View>
  );
  showDialog({
    title: CONFLICTS_TITLE,
    size: 'medium',
    children,
    description: repairs ? REPAIR_NOTE : NO_CORRECTION,
    descriptionAlign: 'left',
    primaryLabel: repairs ? REPAIR_LABEL : '닫기',
    secondaryLabel: '무시',
  }).then(
    (answer) => {
      if (answer === 'secondary') {
        app.continuity?.dismiss(chatId, finding);
      }
      if (answer !== 'primary' || !repairs) {
        return;
      }
      if (replies >= REPLIES_PER_MESSAGE) {
        return showToast(TOO_MANY_REPLIES, 'error');
      }
      app.delivery.repair(
        chatId,
        finding.conflicts.map(({ entry }) => entry.nodeId),
      );
      reroll({
        hasPressedSituationalPrompt: false,
        isAutoPlay: false,
        isContinue: false,
        isRecommended: false,
        isReroll: true,
      });
    },
    (error: unknown) => showToast(errorMessage(error), 'error'),
  );
}

/** The props of MessageWrapper the wrapper reads. */
interface MessageWrapperProps {
  role?: string;
  children?: Node;
}

/** The row being drawn: its chat, and the reminders its message went out with. */
interface SentRow {
  chatId: string | null;
  reminders: ReadonlyArray<Reminder>;
  /** The pills of the row's replies, the newest last. */
  pills: ReadonlyArray<ReplyPill>;
}

const NONE: SentRow = { chatId: null, reminders: [], pills: [] };
const NO_REMINDERS: ReadonlyArray<Reminder> = [];

/** The props of ChatBubble the wrapper reads. */
interface ChatBubbleProps {
  children?: Node;
}

/** How many changes after one message each get a line of their own. */
const STEPS_SHOWN = 3;

/** What a change did, on one line. A change of one entry, or of its place on the standing list, is told by its name. */
function lineOf(item: LogItem): string {
  const headline = headlineOf(item);
  const named = onlyChangeOf(item) && !item.rewound && !item.collections?.length;
  const line = named ? headline : `${headline} · ${countsOf(item)}`;
  return item.cause === 'reset' ? line : `기억 · ${line}`;
}

let useDataState: (() => { sortOrder: string } | undefined) | undefined;

/** A hook: the order the story chat's list is sorted in. Crack's hook throws outside a story chat. */
function useSortOrder(): string {
  useDataState ??= crackHook<{ sortOrder: string }>('useEpisodeChatDataState');
  return useDataState()?.sortOrder ?? 'desc';
}

/** The changes to the chat's memories after one message. */
function StepsAfter(props: { app: App; chatId: string; messageId: string }) {
  const { app, chatId, messageId } = props;
  const sortOrder = useSortOrder();
  const [unfolded, setUnfolded] = useState(false);
  const steps = useStored(app.timeline, () => app.timeline.after(chatId, sortOrder, messageId));
  useEffect(() => app.timeline.open(chatId, sortOrder), [chatId, sortOrder]);
  if (!steps || !findDesignSystem()) {
    return null;
  }
  const { View } = crack();
  const folds = steps.length > STEPS_SHOWN;
  return (
    <View ph={16} pt={8} items="start">
      {folds ? (
        <StepLine
          text={`기억 변경 ${steps.length}번`}
          mark={unfolded ? '접기' : '펼치기'}
          onPress={() => setUnfolded(!unfolded)}
        />
      ) : null}
      {folds && !unfolded
        ? null
        : steps.map((step) => (
            <StepLine
              key={step.checkpoint}
              text={lineOf(step)}
              mark="›"
              onPress={() => openChange(app, chatId, step.checkpoint)}
            />
          ))}
    </View>
  );
}

function StepLine(props: { text: string; mark: string; onPress(): void }) {
  const { Pressable, Typo, View } = crack();
  return (
    <Pressable
      row
      items="center"
      gap={6}
      pv={8}
      pressedEffect
      accessibilityRole="button"
      accessibilityLabel={props.text}
      style={{ maxWidth: '100%' }}
      onPress={() => props.onPress()}
    >
      <View style={{ flexShrink: 1 }}>
        <Typo size="xs" leading="none" fontColor="lineGray2" numberOfLines={1}>
          {props.text}
        </Typo>
      </View>
      <Typo size="xs" leading="none" fontColor="lineGray2">
        {props.mark}
      </Typo>
    </Pressable>
  );
}

/** The IDs of a row's messages, the oldest first: the versions of one reply, or one message. */
const idsOf = (messageGroup: MessageRowProps['messageGroup']): Array<string> =>
  messageGroup.map(({ _id }) => _id).sort();

/** Wraps Crack's EpisodeChatMessage, MessageWrapper, and ChatBubble. Returns the undo. */
export function installMessageUi(app: App): () => void {
  const Sent = createContext<SentRow>(NONE);
  const unwrapRow = wrapFunction<MessageRowProps>('EpisodeChatMessage', (EpisodeChatMessage) => {
    function HyperthymesiaChatMessage(props: MessageRowProps) {
      const chatId = useChatIdOfScreen();
      const message = props.messageGroup.find(({ role }) => role === 'user');
      const messageId = message ? message._id : null;
      const reminders = useStored(app.deliveries, () =>
        chatId !== null && messageId !== null
          ? app.deliveries.reminders(chatId, messageId)
          : undefined,
      );
      const finding = useStored(app.continuity, () =>
        chatId === null ? undefined : app.continuity?.finding(chatId),
      );
      const corrections = useStored(app.corrections, () => app.corrections.of(chatId ?? ''));
      const [sheet, setSheet] = useState<Node>(null);
      const reroll = useReroll();
      useEffect(() => {
        if (chatId !== null && messageId !== null) {
          app.deliveries.open(chatId);
        }
      }, [chatId, messageId]);
      const replyId = message ? null : (props.messageGroup[0]?._id ?? null);
      useEffect(() => {
        if (chatId !== null && replyId !== null) {
          app.corrections.open(chatId);
        }
      }, [chatId, replyId]);
      const onClose = () => setSheet(null);
      const pillOf = ({ _id: id, content = '' }: StoryMessage): Array<ReplyPill> => {
        if (chatId === null) {
          return [];
        }
        if (finding?.messageId === id && content === finding.reply) {
          const { changes, conflicts } = finding;
          return [
            {
              messageId: id,
              label: changes
                ? `${CONFLICTS_TITLE} ${changes.length} · 고치기`
                : `${CONFLICTS_TITLE} ${conflicts.length}`,
              onPress: () =>
                changes
                  ? setSheet(
                      <ProposalSheet
                        app={app}
                        chatId={chatId}
                        finding={finding}
                        changes={changes}
                        onClose={onClose}
                      />,
                    )
                  : inspectConflicts(app, chatId, finding, reroll, props.messageGroup.length),
            },
          ];
        }
        const correction = corrections.get(id);
        return correction && sameReply(content, correction.text)
          ? [
              {
                messageId: id,
                label: `기억에 맞게 고침 ${correction.changes.length} · 원본 보기`,
                onPress: () =>
                  setSheet(
                    <CorrectedSheet
                      app={app}
                      chatId={chatId}
                      messageId={id}
                      correction={correction}
                      onClose={onClose}
                    />,
                  ),
              },
            ]
          : [];
      };
      const pills = props.messageGroup.flatMap(pillOf);
      // One view, because an inverted list lays the parts of a row out from the bottom up.
      const { View } = native();
      return (
        <View>
          <Sent.Provider
            value={
              reminders || pills.length
                ? { chatId, reminders: reminders || NO_REMINDERS, pills }
                : NONE
            }
          >
            <EpisodeChatMessage {...props} />
          </Sent.Provider>
          {sheet}
          {chatId === null ? null : (
            <ErrorBoundary fallback={null}>
              {idsOf(props.messageGroup).map((id) => (
                <StepsAfter key={id} app={app} chatId={chatId} messageId={id} />
              ))}
            </ErrorBoundary>
          )}
        </View>
      );
    }
    // A row whose story chat state cannot be read is drawn as Crack draws it.
    return function GuardedChatMessage(props: MessageRowProps) {
      return (
        <ErrorBoundary fallback={<EpisodeChatMessage {...props} />}>
          <HyperthymesiaChatMessage {...props} />
        </ErrorBoundary>
      );
    };
  });
  const unwrapParts = wrapFunction<MessageWrapperProps>('MessageWrapper', (MessageWrapper) => {
    return function HyperthymesiaMessageWrapper(props: MessageWrapperProps) {
      const { chatId, reminders, pills } = useContext(Sent);
      if (pills.length && props.role !== 'user' && findDesignSystem()) {
        return (
          <MessageWrapper {...props}>
            {props.children}
            <DrawnReplyPill key="hyperthymesia-reply" pills={pills} />
          </MessageWrapper>
        );
      }
      if (props.role !== 'user' || chatId === null || !reminders.length || !findDesignSystem()) {
        return <MessageWrapper {...props} />;
      }
      return (
        <MessageWrapper {...props}>
          <Pills
            key="hyperthymesia-pills"
            reminders={reminders}
            onPress={(reminder) => inspectSent(app, chatId, reminder)}
          />
          {props.children}
        </MessageWrapper>
      );
    };
  });
  const unwrapBubble = wrapFunction<ChatBubbleProps>('ChatBubble', (ChatBubble) => {
    return function HyperthymesiaChatBubble(props: ChatBubbleProps) {
      const { chatId, reminders, pills } = useContext(Sent);
      if (chatId === null || (!reminders.length && !pills.length) || !findDesignSystem()) {
        return <ChatBubble {...props} />;
      }
      return (
        <Fragment>
          {reminders.length ? (
            <Pills
              bubble
              reminders={reminders}
              onPress={(reminder) => inspectSent(app, chatId, reminder)}
            />
          ) : null}
          <ChatBubble {...props} />
          {pills.length ? <DrawnReplyPill bubble pills={pills} /> : null}
        </Fragment>
      );
    };
  });
  return () => {
    unwrapRow();
    unwrapParts();
    unwrapBubble();
  };
}

interface ReplyPillProps {
  /** For the bubble layout, whose row already keeps its parts off the screen's edges. */
  bubble?: boolean;
  pills: ReadonlyArray<ReplyPill>;
}

/** The pill of the reply the row draws, of those the player swipes between. */
function DrawnReplyPill(props: ReplyPillProps) {
  return (
    <ErrorBoundary fallback={null}>
      <PillOfDrawn {...props} />
    </ErrorBoundary>
  );
}

let useMessageState: (() => { message?: StoryMessage } | undefined) | undefined;

function PillOfDrawn({ bubble, pills }: ReplyPillProps) {
  useMessageState ??= crackHook<{ message?: StoryMessage }>('useEpisodeChatMessageState');
  const drawn = useMessageState()?.message;
  const pill = drawn ? pills.find((each) => each.messageId === drawn._id) : pills[pills.length - 1];
  if (!pill) {
    return null;
  }
  const { Pressable, Typo, View } = crack();
  return (
    <View row ph={bubble ? 0 : 16} pt={bubble ? 6 : 12}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pill.label}
        pressedEffect
        border
        rounded={12}
        bg="card"
        style={{ paddingHorizontal: 10, paddingVertical: 4 }}
        onPress={() => pill.onPress()}
      >
        <Typo size="xs" leading="none" fontColor="primary" numberOfLines={1}>
          {pill.label}
        </Typo>
      </Pressable>
    </View>
  );
}

function Pills(props: {
  bubble?: boolean;
  reminders: ReadonlyArray<Reminder>;
  onPress(reminder: Reminder): void;
}) {
  const { Pressable, Typo, View } = crack();
  const manual = props.reminders.filter((item) => item.origin === 'manual');
  const picked = new Set(manual.map((item) => item.nodeId));
  const auto = props.reminders.filter(
    (item) => item.origin === 'auto' && (!item.nodeId || !picked.has(item.nodeId)),
  );
  return (
    <View
      row
      gap={6}
      ph={props.bubble ? 0 : 16}
      pb={props.bubble ? 6 : 12}
      style={{ flexWrap: 'wrap', justifyContent: props.bubble ? 'flex-end' : 'flex-start' }}
    >
      {manual.concat(auto.length === 1 ? auto : []).map((reminder, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          accessibilityLabel={`보낸 기억 ${reminder.title}`}
          pressedEffect
          border
          rounded={12}
          bg="card"
          style={{ paddingHorizontal: 10, paddingVertical: 4 }}
          onPress={() => props.onPress(reminder)}
        >
          <Typo size="xs" leading="none" fontColor="primary" numberOfLines={1}>
            {labelOf(reminder)}
          </Typo>
        </Pressable>
      ))}
      {auto.length > 1 ? (
        <MemoryCount
          items={auto.map((item, index) => ({
            id: item.nodeId ?? String(index),
            title: item.title,
            text: item.statement,
            onPress: () => props.onPress(item),
          }))}
        />
      ) : null}
    </View>
  );
}
