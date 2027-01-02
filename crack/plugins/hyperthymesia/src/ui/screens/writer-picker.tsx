// The picker of the model that writes for a feature.
import type { App } from '../../app.ts';
import { rewriteReasoning } from '../../compose/rewrite.ts';
import { writingConnection } from '../../room/destinations.ts';
import type { ModelSwitch } from '../../room/model-switch.ts';
import type { Ai, AiConnection } from '../../../../ai/src/api.ts';
import { Note } from '../../../../lib/kit.tsx';
import { Fragment, h, useStored } from '../../../../lib/react.ts';
import { act } from './page.tsx';
import { choiceOf, useLearnModel, selectionOf } from './app-state.ts';

const SAME_AS_LEARNING_MODEL = '학습 모델과 같음';

/** Who writes for a feature: the learning model until the player picks another, with a note while none can. */
export function WriterPicker(props: {
  app: App;
  ai: Ai;
  credentials: ReadonlyArray<AiConnection>;
  feature: ModelSwitch;
  labels: { connection: string; connectionDesc?: string; model: string; reasoning?: string };
  /** What the feature does without a model that can write. */
  lacks: string;
}) {
  const { app, ai, credentials, feature, labels } = props;
  const learn = useLearnModel(app);
  const own = useStored(feature, () => feature.model());
  const chosen = own ?? learn;
  const connection = credentials.find((each) => each.id === chosen?.credential);
  const name = (own ? '' : chosen?.model) || connection?.defaultModel;
  return (
    <Fragment>
      <ai.AiModelPicker
        operation="generate"
        selection={own ? selectionOf(own) : { connection: { kind: 'inherited' }, model: '' }}
        inherited={{ label: SAME_AS_LEARNING_MODEL, choice: choiceOf(learn?.credential) }}
        reasoningElsewhere={!labels.reasoning}
        labels={{
          ...labels,
          defaultModel: `${own ? '연결의 기본 모델' : SAME_AS_LEARNING_MODEL}${name ? ` (${name})` : ''}`,
        }}
        onChange={(selection, asked) => {
          // A model picked while the learning connection stands in stays on that connection, also
          // after learning moves to another.
          const stays = selection.connection.kind === 'explicit' || (!own && selection.model);
          const { model } = selection;
          const same = own && asked?.id === own.credential && model === own.model;
          act(() =>
            feature.setModel(
              stays && asked
                ? {
                    credential: asked.id,
                    model,
                    reasoning: (same && selection.reasoning) || rewriteReasoning(asked, model),
                    reasoningBudget: selection.reasoningBudget ?? 2048,
                  }
                : undefined,
            ),
          );
        }}
      />
      {writingConnection(credentials, chosen) ? null : <Note text={props.lacks} />}
    </Fragment>
  );
}
