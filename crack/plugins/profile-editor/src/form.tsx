// The player's own fields in Crack's form of a chat profile (ChatProfileForm, module 8732). They are
// a draft until Crack's own button is pressed and its server took the request: one that creates or
// edits the profile, or, in a form opened from a story's or character's page, one that starts a chat.
import { crack, crackIcon } from '../../lib/crack.ts';
import { Note } from '../../lib/kit.tsx';
import {
  childrenOf,
  h,
  replaceElement,
  useEffect,
  useState,
  useSyncExternalStore,
  withChildren,
  wrapFunction,
} from '../../lib/react.ts';
import type { AnyElement, Node } from '../../lib/react.ts';
import { countTags, MEMO_MAX, TAG_MAX, withoutStory, withoutTag, withTag } from './details.ts';
import type { Details, DetailsStore, Draft, ProfileDetails } from './details.ts';
import type { ChatProfile } from './picker.tsx';
import { StoryRow } from './screens.tsx';

const CancelIcon = crackIcon('cancelStroke');
const PlusIcon = crackIcon('plusStroke');

/** Where a form or a sheet was opened from, as Crack logs it. A story's ID is its `characterId`. */
export interface LogContext {
  characterId?: string;
  contentType?: string;
}

/** What Crack opens the form with. A recommended profile, and a chat's copy of one, are not the player's own. */
type FormParams =
  | { mode: 'create'; storyId?: string; logContext?: LogContext }
  | { mode: 'editMine'; chatProfile: ChatProfile; logContext?: LogContext }
  | {
      mode: 'playMine';
      chatProfile: ChatProfile;
      play: { contentType: string; storyId?: string };
    }
  | { mode: 'playRecommended' | 'editRoomCopy' };

export const storyOf = (context: LogContext | undefined): string | undefined =>
  context?.contentType === 'story' ? context.characterId : undefined;

function storyOfForm(params: FormParams): string | undefined {
  switch (params.mode) {
    case 'create':
      return params.storyId ?? storyOf(params.logContext);
    case 'editMine':
      return storyOf(params.logContext);
    case 'playMine':
      return params.play.storyId;
    default:
      return undefined;
  }
}

/** The ID of the player's own profile in the form, or undefined for one being created or not their own. */
const profileIdOf = (params: FormParams): string | undefined =>
  'chatProfile' in params ? params.chatProfile._id : undefined;

export interface FormDeps {
  details: DetailsStore;
  openStories: (params: { details: ProfileDetails; storyId: string | undefined }) => void;
}

/** When what the player writes is stored, and where it goes. */
const NOTES = {
  create: '프로필을 추가하면 이 기기에만 저장되고 AI에게 보내지 않아요.',
  editMine: '프로필을 수정하면 이 기기에만 저장되고 AI에게 보내지 않아요.',
  playMine: '대화를 시작하면 이 기기에만 저장되고 AI에게 보내지 않아요.',
};

const isFields = ({ props }: AnyElement): boolean =>
  props.gap === 24 && props.ph === 16 && props.pb === 40;

/** A field's title as Crack's form has them. */
function FieldLabel(props: { label: string; description: string }) {
  const { Typo, View } = crack();
  return (
    <View gap={4} pb={2}>
      <Typo weight="semibold" leading="none">
        {props.label}
      </Typo>
      <Typo size="sm" fontColor="mutedForeground">
        {props.description}
      </Typo>
    </View>
  );
}

/**
 * Adds the fields to the form. `writtenFor` gives the details to store for a profile when its open
 * form is submitted, or for the one being created without an ID. Undefined when nothing changed.
 */
export function installForm({ details, openStories }: FormDeps): {
  isRenderingChanged: () => boolean;
  writtenFor: (profileId?: string) => Details | undefined;
  remove: () => void;
} {
  let open: { profileId: string | undefined; draft: Draft } | undefined;
  let isRenderingChanged = false;

  function TagField({ of }: { of: Draft }) {
    const { Chip, Input, ThemedIcon, View } = crack();
    const all = useSyncExternalStore(details.subscribe, details.all);
    const { tags } = useSyncExternalStore(of.subscribe, of.get);
    const typed = useSyncExternalStore(of.subscribe, of.typedTag);
    const add = (tag: string) => of.change((current) => withTag(current, tag));
    const addTyped = () => {
      add(typed);
      of.typeTag('');
    };
    const offered = countTags(Object.values(all)).filter(([tag]) => !tags.includes(tag));
    return (
      <View gap={8}>
        <FieldLabel label="태그" description="프로필을 고를 때 태그로 모아 볼 수 있어요" />
        {Chip && tags.length ? (
          <View row gap={8} style={{ flexWrap: 'wrap' }}>
            {tags.map((tag) => (
              <Chip
                key={tag}
                label={tag}
                size="small"
                variant="primary"
                RightIcon={<ThemedIcon icon={CancelIcon} size={12} />}
                accessibilityRole="button"
                accessibilityLabel={`${tag} 태그 빼기`}
                onPress={() => of.change((current) => withoutTag(current, tag))}
              />
            ))}
          </View>
        ) : null}
        <Input
          accessibilityLabel="새 태그"
          placeholder="태그 입력 후 완료"
          value={typed}
          maxLength={TAG_MAX}
          autoCapitalize="none"
          returnKeyType="done"
          submitBehavior="submit"
          onChangeText={of.typeTag}
          onSubmitEditing={addTyped}
          onBlur={addTyped}
        />
        {Chip && offered.length ? (
          <View row gap={8} style={{ flexWrap: 'wrap' }}>
            {offered.map(([tag]) => (
              <Chip
                key={tag}
                label={tag}
                size="small"
                variant="outline"
                LeftIcon={<ThemedIcon icon={PlusIcon} size={12} />}
                accessibilityRole="button"
                accessibilityLabel={`${tag} 태그 붙이기`}
                onPress={() => add(tag)}
              />
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  function OwnFields(props: { of: Draft; storyId: string | undefined; note: string }) {
    const { of, storyId } = props;
    const { Button, Divider, IconButton, TextField, ThemedIcon, Typo, View } = crack();
    const { memo, stories } = useSyncExternalStore(of.subscribe, of.get);
    return (
      <View gap={24}>
        <Divider />
        <View gap={4}>
          <Typo size="lg" weight="semibold" leading="none">
            나만 보는 정보
          </Typo>
          <Note text={props.note} />
        </View>
        <TagField of={of} />
        <View gap={8}>
          <FieldLabel label="메모" description="나만 보는 설명이에요. 검색할 때도 찾아요" />
          <TextField
            value={memo}
            placeholder="언제 쓰는 프로필인지 적어 보세요"
            minHeight={66}
            maxLength={MEMO_MAX}
            textInputProps={{ accessibilityLabel: '메모' }}
            BottomAdornment={
              <Typo size="xs" fontColor="mutedForeground" leading="none">
                {`${memo.length}/${MEMO_MAX}`}
              </Typo>
            }
            onChangeText={(text) => of.change((current) => ({ ...current, memo: text }))}
          />
        </View>
        <View gap={8}>
          <FieldLabel
            label="연결한 스토리"
            description="연결한 스토리에서 프로필을 고를 때 맨 위에 보여요"
          />
          {stories.map((story) => (
            <StoryRow key={story.id} story={story}>
              <IconButton
                Icon={<ThemedIcon icon={CancelIcon} />}
                variant="plain"
                size="small"
                accessibilityLabel={`${story.name} 연결 해제`}
                onPress={() => of.change((current) => withoutStory(current, story.id))}
              />
            </StoryRow>
          ))}
          <Button
            label="스토리 연결"
            variant="outline"
            size="default"
            fullWidth
            LeftIcon={<ThemedIcon icon={PlusIcon} />}
            onPress={() => openStories({ details: of, storyId })}
          />
        </View>
      </View>
    );
  }

  function fieldsOf(params: FormParams, draft: Draft): Node {
    switch (params.mode) {
      case 'create':
      case 'editMine':
      case 'playMine':
        return <OwnFields of={draft} storyId={storyOfForm(params)} note={NOTES[params.mode]} />;
      default:
        return null;
    }
  }

  const remove = wrapFunction<{ params: FormParams }>('ChatProfileForm', (Form) => {
    return function ProfileEditorForm(props) {
      const { params } = props;
      const profileId = profileIdOf(params);
      const [draft] = useState(() => details.draft(profileId));
      useSyncExternalStore(draft.subscribe, draft.get);
      useSyncExternalStore(draft.subscribe, draft.typedTag);
      useEffect(() => {
        open = { profileId, draft };
        return () => {
          open = undefined;
        };
      }, []);
      // Crack's form renders as part of this component, hooks and all, so its fields can be added to.
      // It asks whether it has changes as it renders, for its button and for its warning on leaving.
      let form: Node;
      isRenderingChanged = draft.isChanged();
      try {
        form = Form(props);
      } finally {
        isRenderingChanged = false;
      }
      const added = fieldsOf(params, draft);
      return (
        (added &&
          replaceElement(form, isFields, (fields) =>
            withChildren(fields, ...childrenOf(fields), added),
          )) ||
        form
      );
    };
  });
  return {
    isRenderingChanged: () => isRenderingChanged,
    writtenFor: (profileId) =>
      open && open.profileId === profileId && open.draft.isChanged()
        ? open.draft.submitted()
        : undefined,
    remove,
  };
}
