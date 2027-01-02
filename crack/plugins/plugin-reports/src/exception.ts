// What a report says about an error. An error's message and the header of its stack can quote a chat or
// an answer of a server, so neither is sent: only names and places in the code, and the message when it
// is one of the engine's own.
import { isRecord, text } from '../../lib/util.ts';

export interface Thrown {
  error: unknown;
  /** What was running, in Palace's words. */
  where: string;
  /** The plugin whose code threw, when Palace knows it. Otherwise the stack tells. */
  plugin?: string;
  /** Whether Palace caught it, so the app went on. */
  handled: boolean;
  fatal?: boolean;
}

/** A call on the stack. */
export interface Frame {
  function: string;
  /** The script's path in the patches file when it is ours, and otherwise whose code it is. */
  file: string;
  /** An address in the script's bytecode. */
  address?: number;
  /** Whether the patches file ships the script. */
  ours: boolean;
}

/** What a report says about an error. */
export interface ErrorReport {
  plugin: string;
  where: string;
  type: string;
  message: string;
  handled: boolean;
  fatal: boolean;
  /** The innermost first. */
  frames: Array<Frame>;
  /** The same for every report of one error. */
  fingerprint: string;
}

/** Whose code a script is: the patches file's, a plugin from elsewhere, or Crack's. */
type Owner = { kind: 'ours'; plugin?: string } | { kind: 'outside' } | { kind: 'crack' };

const MAX_FRAMES = 50;

/** A frame of Hermes, whose line is always 1 and whose column is an address in the bytecode. */
const FRAME = /^ +at (.+) \((?:address at (.+):1:(\d+)|native)\)$/;
/** A script in the APK's assets, whose path React Native gives without the scheme and a slash before it. */
const OURS = /^crack-inject\/((?:chunks\/|plugins\/)?([\w.-]+)\.hbc)$/;

/** Hermes's own messages, which name nothing but an identifier in the code. */
const ENGINE_MESSAGES = [
  /^(?:undefined|null|[A-Za-z_$]{1,40}) is not (?:a function|an object|iterable|a constructor)$/,
  /^Cannot (?:read|set) propert(?:y|ies) (?:'[A-Za-z_$]{1,40}' )?of (?:undefined|null)$/,
  /^Cannot convert (?:undefined|null) value to object$/,
  /^Property '[A-Za-z_$]{1,40}' doesn't exist$/,
  /^Maximum call stack size exceeded(?: \(native stack depth\))?$/,
];

const isName = (name: string) => /^[\w$.<>[\] -]{1,80}$/.test(name);

function ownerOf(file: string): Owner {
  const ours = OURS.exec(file);
  if (ours) {
    return { kind: 'ours', plugin: ours[1].startsWith('plugins/') ? ours[2] : undefined };
  }
  return { kind: file.includes('crack-inject/') ? 'outside' : 'crack' };
}

/** The stack's frames, the innermost first, without what the message may have put between them. */
function framesOf(stack: string, message: string): Array<{ frame: Frame; owner?: Owner }> {
  const start = message ? stack.indexOf(message) : -1;
  return stack
    .slice(start < 0 ? 0 : start + message.length)
    .split('\n')
    .flatMap((line) => {
      const match = FRAME.exec(line);
      if (!match) {
        return [];
      }
      const [, name, file, address] = match;
      const owner = file ? ownerOf(file) : undefined;
      const script = file && OURS.exec(file)?.[1];
      const frame: Frame = {
        function: isName(name) ? name : 'anonymous',
        file: script || (owner?.kind ?? 'native'),
        ...(owner && { address: Number(address) }),
        ours: Boolean(script),
      };
      return [{ frame, owner }];
    })
    .slice(0, MAX_FRAMES);
}

/**
 * Names the code that threw, to tell errors apart: the innermost function with a name in the plugin's own
 * script, not a shared helper that every async function runs through. The build drops many names, so
 * without one it is the innermost function's address, which changes with the build.
 */
function placeOf(frames: Array<Frame>): string {
  const ours = frames.filter((frame) => frame.ours);
  const plugins = ours.filter(({ file }) => file.startsWith('plugins/'));
  const candidates = plugins.length ? plugins : ours;
  if (!candidates.length) {
    return 'unknown';
  }
  const named = candidates.find((frame) => frame.function !== 'anonymous');
  return named?.function ?? `${candidates[0].file}:${candidates[0].address}`;
}

/**
 * What to report about the error, or undefined for one that is not of a plugin in `shipped`. One nobody
 * caught counts as a plugin's only when the plugin's or Palace's own code threw it: Crack's errors often
 * pass through a function or component that a plugin wraps.
 */
export function errorReportOf(
  thrown: Thrown,
  shipped: ReadonlySet<string>,
): ErrorReport | undefined {
  const error = isRecord(thrown.error) || thrown.error instanceof Error ? thrown.error : undefined;
  const message = text(error?.message);
  const calls = framesOf(text(error?.stack), message);
  const scripts = calls.flatMap(({ owner }) => owner ?? []);
  if (!thrown.handled && scripts[0]?.kind !== 'ours') {
    return undefined;
  }
  const culprit = scripts.find(
    (owner) => owner.kind === 'outside' || (owner.kind === 'ours' && owner.plugin),
  );
  const plugin =
    thrown.plugin ?? (culprit?.kind === 'ours' ? culprit.plugin : culprit ? undefined : 'palace');
  if (!plugin || (plugin !== 'palace' && !shipped.has(plugin))) {
    return undefined;
  }

  const name = text(error?.name);
  const type = /^[\w$]{1,60}$/.test(name) ? name : 'Error';
  const frames = calls.map(({ frame }) => frame);
  const place = placeOf(frames);
  const value = ENGINE_MESSAGES.some((known) => known.test(message))
    ? message
    : `Thrown in ${place} (message not sent)`;
  return {
    plugin,
    where: thrown.where,
    type,
    message: value,
    handled: thrown.handled,
    fatal: Boolean(thrown.fatal),
    frames,
    fingerprint: [plugin, type, value, place, thrown.where].join('|'),
  };
}
