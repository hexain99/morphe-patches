// The graph on the memory page.
import { crack } from '../../../../lib/crack.ts';
import { Note, Spinner } from '../../../../lib/kit.tsx';
import { Fragment, h, useEffect, useMemo, useRef, useState } from '../../../../lib/react.ts';
import { findGraphParts } from '../../platform/graph.ts';
import { GraphCanvas } from '../graph.tsx';
import { entityOf, graphOf, layOut } from '../graph-layout.ts';
import type { GraphLayout } from '../graph-layout.ts';
import { useLoaded } from './page.tsx';
import type { RoomParams } from './page.tsx';
import { useLearning } from './app-state.ts';

/**
 * The room's memories as a graph: a card for each person and thing, which opens in place to list the
 * memories that a link the store holds joins to it. Pressing a memory opens its details over this
 * screen, so going back returns here. With `focus`, the card that lists that memory starts open.
 */
export function Graph(
  props: RoomParams & { focus?: string; visits: number; onOpen: (nodeId: string) => void },
) {
  const { app, chatId, focus, visits, onOpen } = props;
  const { Divider, View } = crack();
  const { through } = useLearning(app, chatId).status;
  const [view] = useLoaded(() => app.view(chatId), [through, visits]);
  const parts = useMemo(findGraphParts, []);
  const start = useMemo(() => {
    const entry = view?.entries.find(({ nodeId }) => nodeId === focus);
    return view && entry ? entityOf(view, entry)?.nodeId : undefined;
  }, [view, focus]);
  const [toggled, setToggled] = useState<string | null | undefined>(undefined);
  const open = (toggled === undefined ? start : toggled) || undefined;
  const graph = useMemo(() => view && graphOf(view), [view]);
  const before = useRef<GraphLayout | null>(null);
  const layout = useMemo(
    () =>
      parts && graph?.entities.length ? layOut(parts.dagre, graph, open, before.current) : null,
    [parts, graph, open],
  );
  useEffect(() => {
    before.current = layout;
  }, [layout]);
  return (
    <Fragment>
      <View ph={20} pv={12} gap={8}>
        {!parts ? (
          <Note text="이 버전의 크랙에서는 그래프를 그릴 수 없습니다." />
        ) : !view ? (
          <Spinner />
        ) : !layout ? (
          <Note text="인물이나 사물을 아직 배우지 않았습니다. 대화에서 배우면 여기에 나타납니다." />
        ) : focus && !start ? (
          <Note text="이 기억은 이제 그래프에 없습니다." />
        ) : (
          <Note text="인물·사물을 누르면 이어진 기억이 펼쳐지고, 함께 나오지 않는 것은 회색이 됩니다. 선은 같은 기억에 가장 많이 함께 나온 사이를 잇습니다." />
        )}
      </View>
      <Divider />
      {parts && layout ? (
        <GraphCanvas
          parts={parts}
          layout={layout}
          marked={focus}
          onToggle={({ nodeId }) => setToggled(nodeId === open ? null : nodeId)}
          onOpen={(entry) => onOpen(entry.nodeId)}
        />
      ) : null}
    </Fragment>
  );
}
