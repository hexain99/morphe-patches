// The list on the memory page: what the room remembers, with what a search or a filter keeps of it.
import type { App } from '../../app.ts';
import { LEARNED_SOURCE } from '../../store/view.ts';
import type { Entry } from '../../store/view.ts';
import { crack } from '../../../../lib/crack.ts';
import { Note, Section } from '../../../../lib/kit.tsx';
import { Fragment, h, useEffect, useMemo, useState, useStored } from '../../../../lib/react.ts';
import { toggled } from '../../../../lib/util.ts';
import { currentOf } from '../current-state.ts';
import { LISTED_BY, SPEECH_TITLE, STANDING_TITLE } from '../words.ts';
import { useLoaded, act } from './page.tsx';
import type { RoomParams } from './page.tsx';
import { useCredentials, useOwned, useLearning } from './app-state.ts';
import { learnedOf } from '../memory-details.ts';
import { MemoryRow } from './memory-row.tsx';

const CURRENT_LABEL = '지금 상태';
const SPEECH_NOTE = '그 인물이 나올 때 붙습니다.';
const STANDING_NOTE =
  '어느 메시지에나 자리가 되는 만큼 붙습니다. AI가 고르고, 직접 넣거나 뺄 수 있습니다.';

export type MemoryState = Awaited<ReturnType<typeof loadMemory>>;

/** What the room remembers, with the messages each entry cites and the last message it learned from. */
export async function loadMemory(app: App, chatId: string) {
  await app.ready;
  const room = await app.graph.room(chatId);
  const learned = room && (await app.graph.chain(room.head)).find((step) => step.learned);
  const view = await app.view(chatId);
  const entries = new Set(view.entries.map((entry) => entry.nodeId));
  /** The promises that were kept or dropped, which are no entries: they open only by themselves. */
  const closed = view.known
    .filter((row) => row.kind === 'promise' && !entries.has(row.nodeId))
    .map(({ revision, nodeId, kind, title, body }): Entry => ({
      revision,
      nodeId,
      kind,
      title,
      body,
      source: LEARNED_SOURCE,
    }));
  return {
    view,
    closed,
    cited: await app.cited(
      chatId,
      [...view.entries, ...closed].map((entry) => entry.revision),
    ),
    learnedThrough: learned?.throughPos ?? 0,
  };
}

/** How far the chat was learned, as stored, and what keeps the memories from following it now. */
function LearnedNote(props: RoomParams & { through: number }) {
  const { app, chatId, through } = props;
  const owned = useOwned(app, chatId);
  const { choice, status } = useLearning(app, chatId);
  const { loaded, credentials } = useCredentials(app);
  const connected = !loaded || credentials.some((each) => each.id === choice?.credential);
  const frozen =
    owned === false
      ? '이 채팅에서 Hyperthymesia가 꺼져 있어'
      : !choice
        ? 'AI 연결을 아직 고르지 않아'
        : !connected
          ? '고른 AI 연결이 없어'
          : status.state === 'paused' || status.state === 'blocked'
            ? '배우기가 멈춰 있어'
            : '';
  const learned = through
    ? `메시지 ${through}까지 배운 내용입니다.`
    : '아직 대화에서 배운 내용이 없습니다.';
  const next = frozen
    ? `${frozen} 그 뒤의 대화는 반영되지 않습니다.`
    : status.state === 'working'
      ? '그 뒤의 대화를 배우는 중입니다.'
      : status.waiting
        ? `끝난 턴 ${status.waiting}개는 아직 반영되지 않았습니다.`
        : '';
  return <Note text={[learned, next].filter(Boolean).join(' ')} />;
}

/** The two lists of the memory page, as Crack's own filters look. */
function MemoryFilter(props: { current: boolean; onChange(current: boolean): void }) {
  const { Button, Chip = Button, View } = crack();
  return (
    <View row gap={8}>
      {[false, true].map((current) => (
        <Chip
          key={String(current)}
          label={current ? CURRENT_LABEL : '전체'}
          variant={current === props.current ? 'primary' : 'outline'}
          accessibilityRole="button"
          accessibilityState={{ selected: current === props.current }}
          onPress={() => props.onChange(current)}
        />
      ))}
    </View>
  );
}

/** What the player just deleted, and a button that brings it back. */
function RemovedNote(props: RoomParams & { entry: Entry; onRestored: () => void }) {
  const { app, chatId, entry } = props;
  const { Button, View } = crack();
  const restore = () =>
    act(() => app.amend(chatId, [{ from: entry.revision, put: {} }], 'restore'), props.onRestored);
  return (
    <View row items="center" gap={12}>
      <View flex>
        <Note text={`“${entry.title}”을 지웠습니다.`} />
      </View>
      <Button variant="outline" size="small" label="되돌리기" onPress={restore} />
    </View>
  );
}

/** The entries to show: the one in focus, what the query finds, or all, with the standing list and the forms of address apart unless only what still holds shows. */
function entriesOf(
  state: MemoryState | null,
  { focus, query, filtered }: { focus?: string; query: string; filtered: boolean },
): {
  standing: ReadonlyArray<Entry>;
  speech: ReadonlyArray<Entry>;
  shown: ReadonlyArray<Entry> | null;
} {
  if (!state) {
    return { standing: [], speech: [], shown: null };
  }
  const { view, closed } = state;
  if (focus) {
    const shown = [...view.entries, ...closed].filter((entry) => entry.nodeId === focus);
    return { standing: [], speech: [], shown };
  }
  if (query) {
    return { standing: [], speech: [], shown: view.find(query) };
  }
  if (filtered) {
    return { standing: [], speech: [], shown: view.entries };
  }
  const { standing, speech } = view;
  const shown = view.entries.filter(
    (entry) => !standing.includes(entry) && !speech.includes(entry),
  );
  return { standing, speech, shown };
}

/**
 * What the room remembers: the rules of its collections and what it learned, as the composer sees
 * them. Each opens to its details, and to editing them. 지금 상태 keeps only what still holds, in
 * groups, and a query only what it finds. With `focus`, only that entry shows, open.
 */
export function Memory(
  props: RoomParams & {
    focus?: string;
    loaded?: MemoryState;
    query: string;
    visits: number;
    /** Told whether there are entries to search, once they are read. */
    onSearchable: (searchable: boolean) => void;
    /** Shows every entry again. */
    onAll: () => void;
    /** Shows the entry, by its node, in the graph. */
    onAround: (nodeId: string) => void;
  },
) {
  const { app, chatId, focus, visits } = props;
  const query = props.query.trim();
  const { Button, View } = crack();
  const { status } = useLearning(app, chatId);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(props.focus ? [props.focus] : []));
  const [removed, setRemoved] = useState<Entry | null>(null);
  const [filtered, setFiltered] = useState(false);
  // A room that does not learn takes up a fork's checkpoint without moving `through`.
  const prepared = useStored(app.sessions, () => app.sessions.view(chatId));
  const [state, reload] = useLoaded(
    () => loadMemory(app, chatId),
    [status.through, prepared, visits],
    props.loaded,
  );
  const toggle = (nodeId: string) => setOpen((before) => toggled(before, nodeId));
  const { standing, speech, shown } = entriesOf(state, { focus, query, filtered });
  const searchable = !!state?.view.entries.length && !focus;
  useEffect(() => {
    if (state) {
      props.onSearchable(searchable);
    }
  }, [state, searchable]);
  const current = useMemo(
    () => (state && filtered && searchable ? currentOf(state.view) : null),
    [state, filtered, searchable],
  );
  const groups = current?.flatMap(({ title, rows }) => {
    const found = rows.filter(({ entry }) => shown?.includes(entry));
    return found.length ? [{ title, rows: found }] : [];
  });
  const rowOf = (entry: Entry, index: number, about?: string, namesakes?: ReadonlyArray<string>) =>
    state && (
      <MemoryRow
        key={entry.revision}
        app={app}
        chatId={chatId}
        state={state}
        entry={entry}
        about={about}
        namesakes={namesakes}
        divided={index > 0}
        expanded={open.has(entry.nodeId)}
        onToggle={() => toggle(entry.nodeId)}
        onChanged={reload}
        onRemoved={() => setRemoved(entry)}
        onAround={() => props.onAround(entry.nodeId)}
      />
    );
  return (
    <Fragment>
      {searchable ? (
        <View ph={20} pt={16}>
          <MemoryFilter current={filtered} onChange={setFiltered} />
        </View>
      ) : null}
      {state && standing.length ? (
        <Section title={STANDING_TITLE}>
          <Note text={STANDING_NOTE} />
          {standing.map((entry, index) =>
            rowOf(entry, index, LISTED_BY[learnedOf(state.view, entry.revision).known?.list || '']),
          )}
        </Section>
      ) : null}
      {speech.length ? (
        <Section title={SPEECH_TITLE}>
          <Note text={SPEECH_NOTE} />
          {speech.map((entry, index) => rowOf(entry, index))}
        </Section>
      ) : null}
      <Section>
        {current && state ? (
          <LearnedNote app={app} chatId={chatId} through={state.learnedThrough} />
        ) : null}
        {removed ? (
          <RemovedNote
            app={app}
            chatId={chatId}
            entry={removed}
            onRestored={() => {
              setRemoved(null);
              reload();
            }}
          />
        ) : null}
        {state && !state.view.entries.length ? (
          <Note text="켜 둔 모음의 규칙도, 대화에서 배운 것도 아직 없습니다." />
        ) : null}
        {focus ? (
          <Button variant="outline" size="small" label="모든 기억 보기" onPress={props.onAll} />
        ) : null}
        {(groups || shown)?.length === 0 && query && !focus ? (
          <Note text="찾는 기억이 없습니다." />
        ) : null}
        {current && !current.length && !query ? (
          <Note text="지금 남아 있는 상태나 약속이 없습니다." />
        ) : null}
        {shown && !shown.length && focus ? <Note text="이 기억은 이제 없습니다." /> : null}
        {current ? null : shown?.map((entry, index) => rowOf(entry, index))}
      </Section>
      {groups?.map(({ title, rows }) => (
        <Section key={title} title={title}>
          {rows.map(({ entry, about, namesakes }, index) => rowOf(entry, index, about, namesakes))}
        </Section>
      ))}
    </Fragment>
  );
}
