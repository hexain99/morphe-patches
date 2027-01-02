// 변경 기록 on the memory page: how the room's memory changed, and taking it back to a step.
import type { Changelog, EntryChange, LogItem } from '../../store/changelog.ts';
import { crack } from '../../../../lib/crack.ts';
import { LinkRow, Note, Section, Spinner } from '../../../../lib/kit.tsx';
import { h, useEffect, useState } from '../../../../lib/react.ts';
import { toggled } from '../../../../lib/util.ts';
import { STANDING_TITLE, whenOf } from '../words.ts';
import { fail, act, DestructiveButton } from './page.tsx';
import type { RoomParams } from './page.tsx';
import { useLearning } from './app-state.ts';
import { CHANGES, headlineOf, countsOf } from '../changelog-words.ts';

const RESET_TO_TITLE = '이 시점으로 초기화';
const RESET_TO_NOTE =
  '이 시점 뒤에 배운 기억과 직접 고친 기억, 변경 기록을 모두 지웁니다. 되돌릴 수 없습니다. 그 뒤의 턴은 자동 학습이나 ‘지금 배우기’로 다시 배울 수 있습니다. 대화 메시지와 사용 중인 규칙 모음, 분기한 채팅을 포함한 다른 채팅의 기억은 그대로입니다.';
/** How many steps the history shows at first, and how many more each press adds. */
const CHANGELOG_PAGE = 20;

/** One entry a step changed. It opens on the memory page while the room still remembers it. */
function ChangeRow(props: { change: EntryChange; present: boolean; onPress: () => void }) {
  const { Pressable, Typo, View } = crack();
  const { change, entry, before } = props.change;
  const was = before && before.body !== entry.body ? before.body : '';
  const content = (
    <View flex gap={2}>
      <View row items="center" gap={6}>
        <View border rounded={6} ph={6}>
          <Typo size="xs" fontColor={change === 'removed' ? 'mutedForeground' : undefined}>
            {CHANGES[change]}
          </Typo>
        </View>
        <View flex>
          <Typo size="sm" weight="medium" numberOfLines={1}>
            {entry.title}
          </Typo>
        </View>
      </View>
      <Typo size="xs" fontColor="mutedForeground" numberOfLines={2}>
        {entry.body}
      </Typo>
      {was ? (
        <Typo size="xs" fontColor="mutedForeground" numberOfLines={2}>
          {`이전: ${was}`}
        </Typo>
      ) : null}
      {props.present ? null : (
        <Typo size="xs" fontColor="mutedForeground">
          지금은 기억에 없음
        </Typo>
      )}
    </View>
  );
  if (!props.present) {
    return <View pv={4}>{content}</View>;
  }
  return (
    <Pressable
      row
      items="center"
      gap={12}
      pv={4}
      pressedEffect
      accessibilityRole="button"
      accessibilityLabel={`${CHANGES[change]} ${entry.title}`}
      onPress={props.onPress}
    >
      {content}
      <Typo size="sm" fontColor="mutedForeground">
        ›
      </Typo>
    </Pressable>
  );
}

/**
 * How the room's memory changed, newest first, from its chain. Each step opens to the entries it
 * added, changed, or removed, and to taking the room back to it, but for the step the room is at.
 * With `focus`, only that step shows, open.
 */
export function Changes(
  props: RoomParams & {
    focus?: number;
    listed?: boolean;
    visits: number;
    /** Opens the entry, by its node. */
    onOpen: (nodeId: string) => void;
    /** Shows every step again. */
    onAll: () => void;
  },
) {
  const { app, chatId, focus } = props;
  const { Button, Divider, View } = crack();
  const { status } = useLearning(app, chatId);
  const [limit, setLimit] = useState(CHANGELOG_PAGE);
  const [open, setOpen] = useState<ReadonlySet<number>>(
    new Set(props.focus === undefined ? [] : [props.focus]),
  );
  const [log, setLog] = useState<Changelog | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(attempt + 1);
  useEffect(() => {
    let shown = true;
    setState('loading');
    app.changelog(chatId, limit, focus).then(
      (result) => {
        if (shown) {
          setLog(result);
          setState('ready');
        }
      },
      (error: unknown) => {
        if (shown) {
          setState('failed');
          fail(error);
        }
      },
    );
    return () => {
      shown = false;
    };
  }, [app, chatId, status.through, props.visits, limit, focus, attempt]);
  const toggle = (checkpoint: number) => setOpen((before) => toggled(before, checkpoint));
  const resetTo = async (item: LogItem) => {
    const pressed = await crack().showDialog({
      title: RESET_TO_TITLE,
      description: `‘${headlineOf(item)}’ (${whenOf(item.at)})\n${RESET_TO_NOTE}`,
      primaryLabel: '초기화',
      secondaryLabel: '취소',
      backdropDismiss: false,
    });
    if (pressed === 'primary') {
      act(() => app.resetTo(chatId, item.checkpoint, !props.listed), retry);
    }
  };
  if (!log || (!log.items.length && state !== 'ready')) {
    return (
      <Section>
        {state === 'loading' ? (
          <View row items="center" justify="center" gap={8}>
            <Spinner />
            <Note text="기억 변경 기록을 불러오는 중입니다." />
          </View>
        ) : (
          <Button variant="outline" label="다시 시도" onPress={retry} />
        )}
      </Section>
    );
  }
  return (
    <Section>
      {focus === undefined ? null : (
        <Button variant="outline" size="small" label="모든 변경 기록 보기" onPress={props.onAll} />
      )}
      {log.items.length ? null : (
        <Note
          text={
            focus === undefined
              ? '아직 바뀐 적이 없습니다. 대화에서 배우거나 기억을 고치면 여기에 남습니다.'
              : '이 변경은 이제 기록에 없습니다.'
          }
        />
      )}
      {log.items.map((item, index) => {
        const expanded = open.has(item.checkpoint);
        return (
          <View key={item.checkpoint} gap={8}>
            {index ? <Divider /> : null}
            <LinkRow
              label={headlineOf(item)}
              desc={`${item.summary ? `${item.summary}\n` : ''}${whenOf(item.at)} · ${countsOf(item)}`}
              expanded={expanded}
              onPress={() => toggle(item.checkpoint)}
            />
            {expanded ? (
              <View gap={8} pb={8}>
                {item.rewound ? (
                  <Note
                    text={`메시지 ${item.rewound.from}부터 대화가 수정, 삭제, 다시 생성으로 바뀌어, 그 뒤에 배운 것 ${item.rewound.learned}번${item.rewound.edits ? `과 직접 고친 것 ${item.rewound.edits}번` : ''}을 되돌렸습니다. 바뀐 턴은 다시 배웁니다.`}
                  />
                ) : null}
                {[item.changes, item.list].map((changes) =>
                  changes.length ? (
                    <View
                      key={changes === item.list ? 'list' : 'changes'}
                      bg="secondary"
                      rounded={12}
                      ph={14}
                      pv={8}
                      gap={4}
                    >
                      {changes === item.list ? <Note text={STANDING_TITLE} /> : null}
                      {changes.map((change) => (
                        <ChangeRow
                          key={`${change.change}:${change.entry.nodeId}`}
                          change={change}
                          present={log.present.has(change.entry.nodeId)}
                          onPress={() => props.onOpen(change.entry.nodeId)}
                        />
                      ))}
                    </View>
                  ) : null,
                )}
                {item.checkpoint === log.head ? null : (
                  <DestructiveButton label={RESET_TO_TITLE} onPress={() => resetTo(item)} />
                )}
              </View>
            ) : null}
          </View>
        );
      })}
      {log.more || state === 'failed' ? (
        <Button
          variant="outline"
          size="default"
          fullWidth
          label={state === 'failed' ? '다시 시도' : '이전 기록 더 보기'}
          loading={state === 'loading'}
          onPress={state === 'failed' ? retry : () => setLimit(limit + CHANGELOG_PAGE)}
        />
      ) : null}
    </Section>
  );
}
