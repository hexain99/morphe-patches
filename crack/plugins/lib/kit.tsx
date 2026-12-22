// The building blocks of a plugin's settings screens: Crack's components (crack.ts) put together
// the way its own settings screens put them together, so a screen reads as rows and sections.
import { crack, type Color } from './crack.ts';
import { Fragment, h, native, type Node, useState } from './react.ts';

/** A choice as [label, value]. */
export type Option = [label: string, value: string];
/** Choices under a heading. */
export type OptionGroup = [heading: string, options: Option[]];

/** A block of related rows with a heading, closed by a divider as in Crack's settings. */
export function Section(props: { title?: string; children?: Node }) {
  const { Divider, Typo, View } = crack();
  return (
    <Fragment>
      <View ph={20} pt={20} pb={16} gap={12}>
        {props.title ? (
          <Typo
            accessibilityRole="header"
            size="sm"
            weight="semibold"
            fontColor="lineGray2"
            leading="none"
          >
            {props.title}
          </Typo>
        ) : null}
        {props.children}
      </View>
      <Divider />
    </Fragment>
  );
}

const TONES: Record<'plain' | 'ok' | 'error', Color> = {
  plain: 'mutedForeground',
  ok: 'green',
  error: 'destructive',
};

/** Explanatory text, or with a tone the outcome of something. */
export function Note(props: { text: string; tone?: 'ok' | 'error' }) {
  const { Typo } = crack();
  return (
    <Typo size="xs" fontColor={TONES[props.tone || 'plain']}>
      {props.text}
    </Typo>
  );
}

/** A row's title with what it means underneath. */
function Label(props: { label: string; desc?: string; tone?: 'ok' | 'error' }) {
  const { Typo, View } = crack();
  return (
    <View flex gap={4}>
      <Typo size="sm" weight="medium">
        {props.label}
      </Typo>
      {props.desc ? <Note text={props.desc} tone={props.tone} /> : null}
    </View>
  );
}

/** Buttons side by side, wrapping onto more lines when they do not fit. */
export function ButtonRow(props: { children?: Node }) {
  const { View } = crack();
  return (
    <View row gap={8} style={{ flexWrap: 'wrap' }}>
      {props.children}
    </View>
  );
}

/**
 * A labeled text input: Crack's single-line box, or its text field for several lines. The label is
 * ours in both so that it reads like the labels of the other rows. Every edit is passed on, so
 * nothing typed is lost when the screen closes.
 */
export function TextRow(props: {
  label?: string;
  desc?: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  secret?: boolean;
  disabled?: boolean;
  multiline?: boolean;
  autoFocus?: boolean;
  onBlur?: () => void;
}) {
  const { Input, TextField, View } = crack();
  const [text, setText] = useState(props.value);
  const [seen, setSeen] = useState(props.value);
  // The value changed from outside, such as a format choice filling in the prefix.
  if (seen !== props.value) {
    setSeen(props.value);
    if (text !== props.value) setText(props.value);
  }
  const accessibilityLabel = props.label || props.placeholder;
  const state = props.disabled ? 'disabled' : 'enabled';
  const edit = (next: string) => {
    setText(next);
    props.onChange(next);
  };
  return (
    <View gap={8}>
      {props.label ? <Label label={props.label} desc={props.desc} /> : null}
      {props.multiline ? (
        <TextField
          value={text}
          state={state}
          placeholder={props.placeholder || ''}
          minHeight={120}
          textInputProps={{
            accessibilityLabel,
            multiline: true,
            autoCapitalize: 'none',
            autoCorrect: false,
            autoFocus: props.autoFocus,
            onBlur: props.onBlur,
          }}
          onChangeText={edit}
        />
      ) : (
        <Input
          accessibilityLabel={accessibilityLabel}
          value={text}
          state={state}
          placeholder={props.placeholder}
          secureTextEntry={props.secret}
          autoFocus={props.autoFocus}
          onBlur={props.onBlur}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={edit}
        />
      )}
    </View>
  );
}

/** A labeled whole-number input. Passes on each edit that is a number within the limits. */
export function NumberRow(props: {
  label: string;
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
}) {
  const { Input, Typo, View } = crack();
  const [text, setText] = useState(String(props.value));
  const [seen, setSeen] = useState(props.value);
  // The value changed from outside, such as a preset.
  if (seen !== props.value) {
    setSeen(props.value);
    if (parseInt(text, 10) !== props.value) setText(String(props.value));
  }
  return (
    <View row items="center" gap={12}>
      <Typo flex={1} size="sm" weight="medium">
        {props.label}
      </Typo>
      <View width={104}>
        <Input
          accessibilityLabel={props.label}
          value={text}
          clearable={false}
          keyboardType="number-pad"
          textAlign="right"
          onChangeText={(next) => {
            setText(next);
            const value = parseInt(next, 10);
            if (isNaN(value)) return;
            if (props.min !== undefined && value < props.min) return;
            if (props.max !== undefined && value > props.max) return;
            props.onChange(value);
          }}
        />
      </View>
    </View>
  );
}

/** One choice out of a list, as Crack's dropdown. */
export function SelectRow(props: {
  label: string;
  desc?: string;
  value: string;
  options?: Option[];
  groups?: OptionGroup[];
  onChange(value: string): void;
}) {
  const { Select, Typo, View } = crack();
  const groups: OptionGroup[] = props.groups || [['', props.options || []]];
  const current = groups
    .flatMap(([, options]) => options)
    .find(([, value]) => value === props.value);
  return (
    <View gap={8}>
      <Label label={props.label} desc={props.desc} />
      {/* A value that is not in the list, such as a model the provider dropped, shows as it is. */}
      <Select.Root
        currentOption={{ value: props.value, label: current ? current[0] : props.value }}
        onChange={(option) => {
          if (option.value !== props.value) props.onChange(option.value);
        }}
      >
        <Select.Trigger />
        <Select.Content>
          {groups.map(([heading, options]) => (
            <Fragment key={heading}>
              {heading ? (
                <Typo size="xs" fontColor="mutedForeground" ph={12} pt={8}>
                  {heading}
                </Typo>
              ) : null}
              {options.map(([label, value]) => (
                <Select.Item key={value} value={value} label={label}>
                  <Select.ItemText>{label}</Select.ItemText>
                  <Select.ItemIndicator />
                </Select.Item>
              ))}
            </Fragment>
          ))}
        </Select.Content>
      </Select.Root>
    </View>
  );
}

/** How far to turn the square, and where to move it so that the two sides drawn are centered. */
const CHEVRONS = {
  right: { transform: [{ rotate: '45deg' }], left: -3 },
  down: { transform: [{ rotate: '135deg' }], top: -3 },
  up: { transform: [{ rotate: '-45deg' }], top: 3 },
};

/**
 * A chevron like the one on Crack's own rows. Crack's icons have no names to find them by, so this
 * draws one: two sides of a square, turned to point the way.
 */
function Chevron(props: { direction: keyof typeof CHEVRONS }) {
  const { View } = crack();
  return (
    <View width={24} height={24} items="center" justify="center">
      <View
        width={11}
        height={11}
        border={1.5}
        borderColor="lineGray1"
        style={{ borderLeftWidth: 0, borderBottomWidth: 0, ...CHEVRONS[props.direction] }}
      />
    </View>
  );
}

/** React Native's small spinner in the chevron's color, in the chevron's place. */
export function Spinner() {
  const { ActivityIndicator } = native();
  const { View } = crack();
  const theme = palace.modules.lookupModule(palace.modules.withProps('Typo', 'useColors'))[0] as
    | { useColors(): { colors: Record<Color, string> } }
    | undefined;
  const color = theme?.useColors().colors.lineGray1;
  return (
    <View width={24} height={24} items="center" justify="center">
      <ActivityIndicator size="small" color={color} />
    </View>
  );
}

/** A row to press. It leads to another screen, or with `expanded` set it shows or hides what is under it. */
export function LinkRow(props: {
  label: string;
  desc?: string;
  tone?: 'ok' | 'error';
  expanded?: boolean;
  /** Shows a spinner in place of the chevron, while what the row leads to loads. */
  loading?: boolean;
  onPress: () => void;
}) {
  const { Pressable } = crack();
  const direction = props.expanded === undefined ? 'right' : props.expanded ? 'up' : 'down';
  return (
    <Pressable
      row
      items="center"
      gap={12}
      pv={4}
      pressedEffect
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
    >
      <Label label={props.label} desc={props.desc} tone={props.tone} />
      {props.loading ? <Spinner /> : <Chevron direction={direction} />}
    </Pressable>
  );
}

/** A row laid out as a LinkRow that leads nowhere, for the items of a list where only some lead somewhere. */
export function ItemRow(props: { label: string; desc?: string; tone?: 'ok' | 'error' }) {
  const { View } = crack();
  return (
    <View row items="center" gap={12} pv={4}>
      <Label label={props.label} desc={props.desc} tone={props.tone} />
    </View>
  );
}

/** A small labeled value, as the status overview shows them. */
export function Stat(props: { label: string; value: string; ok: boolean }) {
  const { Typo, View } = crack();
  return (
    <View width="48%" border rounded={8} ph={12} pv={10} gap={4}>
      <Typo size="xs" fontColor="mutedForeground" leading="none">
        {props.label}
      </Typo>
      <Typo
        size="sm"
        weight="semibold"
        fontColor={props.ok ? 'green' : 'yellowStroke'}
        numberOfLines={1}
      >
        {props.value}
      </Typo>
    </View>
  );
}
