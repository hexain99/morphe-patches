// One memory in the list on the memory page, with what the player can do with it.
import type { Entry, RoomView } from '../../store/view.ts';
import type { Cited } from '../../store/facts.ts';
import { crack } from '../../../../lib/crack.ts';
import { ButtonRow, Details, LinkRow } from '../../../../lib/kit.tsx';
import { Fragment, h } from '../../../../lib/react.ts';
import { entityOf } from '../graph-layout.ts';
import { detailsOf } from '../memory-details.ts';
import { KINDS, PIN_ACTION, UNLIST_ACTION } from '../words.ts';
import { ruleScreen } from './collection.tsx';
import { memoryEditScreen } from './memory-edit.tsx';
import { act } from './page.tsx';
import type { RoomParams } from './page.tsx';

const AROUND_ACTION = '그래프에서 보기';

/** An entry, which opens to its details and to editing, pinning, and deleting it. */
export function MemoryRow(
  props: RoomParams & {
    entry: Entry;
    /** The room's view, and what its entries cite, by revision. */
    state: { view: RoomView; cited: ReadonlyMap<number, Cited> };
    /** The line under the title, the entry's kind and source unless given. */
    about?: string;
    /** A line for each person or thing that shares its name with another. */
    namesakes?: ReadonlyArray<string>;
    /** Whether a line parts it from the row above. */
    divided: boolean;
    expanded: boolean;
    onToggle: () => void;
    /** Told when pinning or deleting was tried, also when it failed. */
    onChanged: () => void;
    onRemoved: () => void;
    /** Shows the entry in the graph. */
    onAround: () => void;
  },
) {
  const { app, chatId, entry, expanded, namesakes = [] } = props;
  const { about = `${KINDS[entry.kind] || entry.kind} · ${entry.source}` } = props;
  const { view, cited } = props.state;
  const { Button, Divider, View } = crack();
  const listed = view.standing.includes(entry);
  const edit = () => {
    if (entry.collectionId) {
      ruleScreen.open({ app, collectionId: entry.collectionId, nodeId: entry.nodeId });
    } else {
      memoryEditScreen.open({ app, chatId, revision: entry.revision });
    }
  };
  const pin = () =>
    act(() =>
      app
        .amend(chatId, [{ from: entry.revision, put: listed ? 'unpin' : 'pin' }], 'edit')
        .finally(props.onChanged),
    );
  const remove = () =>
    act(
      () =>
        app.amend(chatId, [{ from: entry.revision, put: null }], 'delete').finally(props.onChanged),
      props.onRemoved,
    );
  return (
    <View gap={8}>
      {props.divided ? <Divider /> : null}
      <LinkRow
        label={entry.title}
        desc={[expanded ? about : `${about} · ${entry.body}`, ...namesakes].join('\n')}
        expanded={expanded}
        onPress={props.onToggle}
      />
      {expanded ? (
        <Fragment>
          <Details body={entry.body} details={detailsOf(entry, view, cited.get(entry.revision))} />
          <ButtonRow>
            <Button variant="outline" size="small" label="수정" onPress={edit} />
            {view.entries.includes(entry) && !entry.collectionId ? (
              <Button
                variant="outline"
                size="small"
                label={listed ? UNLIST_ACTION : PIN_ACTION}
                onPress={pin}
              />
            ) : null}
            {entry.collectionId ? null : (
              <Button variant="outline" size="small" label="삭제" onPress={remove} />
            )}
            {entityOf(view, entry) ? (
              <Button
                variant="outline"
                size="small"
                label={AROUND_ACTION}
                onPress={props.onAround}
              />
            ) : null}
          </ButtonRow>
        </Fragment>
      ) : null}
    </View>
  );
}
