// The contract between the learner and the model: the request a batch of completed turns makes, and
// how the answer becomes changes to the room's graph. The model describes what the lines say. Only
// this file decides what is stored: it checks that the answer accounts for every line, that each
// excerpt is in its line, that every link names a node the room knew at that line and of the kind
// the role takes, and it alone gives IDs, finds the slot of a state, and moves a promise's phase.
import type { CueKind, NodeKind } from '../schema.ts';
import type { Change, RoleDraft } from '../store/facts.ts';
import { CLOSED_PHASES, type Known } from '../store/view.ts';
import type { Line } from './history.ts';
import { EXTRACTION_INSTRUCTIONS } from './prompt.texts.ts';
import renderRequest from './request.hbs';
import { isRecord } from '../../../lib/util.ts';

/** Changes with the request or the checks, so an attempt made under another one is not committed. */
export const CONTRACT = 3;

const KNOWN_LIMIT = 120;
const TITLE_LIMIT = 60;
const BODY_LIMIT = 200;
const VALUE_LIMIT = 40;
const CUE_LIMIT = 40;
const SUMMARY_LIMIT = 160;
const CUES = 4;
const CUE_KINDS: readonly string[] = ['alias', 'phrase', 'question', 'action', 'condition'];

interface RoleRule {
  kinds: readonly NodeKind[];
  many?: boolean;
  required?: boolean;
  /** Whether the link pins what the target said when it was made. */
  exact?: boolean;
}

const ENTITY: readonly NodeKind[] = ['entity'];
const ANY: readonly NodeKind[] = ['entity', 'scene', 'rule', 'state', 'promise', 'report'];

const ROLES: Record<string, Record<string, RoleRule>> = {
  entity: {},
  scene: {
    actor: { kinds: ENTITY },
    recipient: { kinds: ENTITY },
    item: { kinds: ENTITY },
    location: { kinds: ENTITY },
    witness: { kinds: ENTITY, many: true },
  },
  promise: {
    actor: { kinds: ENTITY, required: true },
    recipient: { kinds: ENTITY },
    item: { kinds: ENTITY },
    condition: { kinds: ENTITY },
  },
  report: { speaker: { kinds: ENTITY, required: true }, about: { kinds: ANY, exact: true } },
  knowledge: {
    knower: { kinds: ENTITY, required: true },
    about: { kinds: ANY, required: true, exact: true },
  },
  'state:held_by': {
    subject: { kinds: ENTITY, required: true },
    holder: { kinds: ENTITY, required: true },
  },
  'state:located_in': {
    subject: { kinds: ENTITY, required: true },
    place: { kinds: ENTITY, required: true },
  },
  'state:relationship': {
    subject: { kinds: ENTITY, required: true },
    qualifier: { kinds: ENTITY, required: true },
    reason: { kinds: ['scene'], exact: true },
  },
  'state:phase': { subject: { kinds: ['promise'], required: true } },
};

/** The role whose target is a state's value, for the states that hold a node. */
export const VALUE_ROLE: Record<string, string> = { held_by: 'holder', located_in: 'place' };
/** The phases a promise may move to from each. */
const NEXT_PHASES: Record<string, readonly string[]> = {
  open: ['due', 'fulfilled', 'abandoned'],
  due: ['fulfilled', 'abandoned'],
};

const size = (text: string): number => Array.from(text).length;

/** Quote marks a model may write in place of the ones a line has. */
const QUOTE_MARKS = /["'“”‘’「」『』]/;

/**
 * Where the excerpt is in the line, in code points, and the line's own text there. A model may
 * compose Hangul differently, write any run of white space, such as a line break or a no-break
 * space, as one space, and change quote marks, so those may differ; every other character must
 * match. Null when the excerpt is not in the line.
 */
export function locate(
  text: string,
  quote: string,
): { lo: number; hi: number; quote: string } | null {
  const chars = Array.from(text.normalize('NFC'));
  const wanted = Array.from(quote.normalize('NFC').replace(/\s+/g, ' ').trim());
  if (!wanted.length) return null;
  const same = (a: string, b: string) => a === b || (QUOTE_MARKS.test(a) && QUOTE_MARKS.test(b));
  for (let lo = 0; lo < chars.length; lo++) {
    let at = lo;
    let index = 0;
    while (index < wanted.length && at < chars.length) {
      if (wanted[index] === ' ' && /\s/.test(chars[at])) {
        while (at < chars.length && /\s/.test(chars[at])) at++;
        index++;
      } else if (same(wanted[index], chars[at])) {
        at++;
        index++;
      } else break;
    }
    if (index === wanted.length) return { lo, hi: at, quote: chars.slice(lo, at).join('') };
  }
  return null;
}
const oneLine = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

/** What the model is told of the room: entities, promises, and states first, then the newest of the rest. */
function knownRows(known: readonly Known[]): Known[] {
  const first = known.filter(
    (row) => row.kind === 'entity' || row.kind === 'promise' || row.kind === 'state',
  );
  const rest = known.filter((row) => !first.includes(row)).sort((a, b) => b.pos - a.pos);
  return first.concat(rest).slice(0, KNOWN_LIMIT);
}

/** The request for the batch, with the turn before it for reference. */
export function buildRequest(
  known: readonly Known[],
  context: readonly Line[],
  batch: readonly Line[],
): string {
  return renderRequest({
    instructions: EXTRACTION_INSTRUCTIONS,
    known: knownRows(known),
    context,
    batch,
  });
}

/** A node as the checks know it at one line: stored, or added by an earlier observation of the answer. */
interface Held {
  kind: NodeKind;
  predicate: string;
  title: string;
  value: string | null;
  /** The stored revision, or the index of the change that says it now. */
  said: number | { change: number };
  roles: readonly { name: string; target: string }[];
}

export interface Reading {
  changes: Change[];
  /** Why observations were left out, one text each. */
  dropped: string[];
  /** The model's summary of what the batch learned, in Korean, or '' when it stores nothing. */
  summary: string;
}

function parse(answer: string): unknown {
  const text = answer
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The changes the answer supports, in the order of its lines, or the error of an answer that cannot
 * be used at all: one that is not the JSON asked for, or does not list every line of the batch in
 * order. An observation that fails a check is left out with whatever refers to it, and the rest stay.
 */
export function readAnswer(
  answer: string,
  batch: readonly Line[],
  known: readonly Known[],
  makeId: () => string,
): Reading | { error: string } {
  const parsed = parse(answer);
  if (!isRecord(parsed) || !Array.isArray(parsed.messages))
    return { error: 'The answer is not the JSON object asked for' };
  const listed: unknown[] = parsed.messages;
  if (
    listed.length !== batch.length ||
    listed.some(
      (item, index) =>
        !isRecord(item) || item.id !== batch[index].id || !Array.isArray(item.observations),
    )
  ) {
    return { error: 'The answer does not list every line of the batch once, in order' };
  }

  const held = new Map<string, Held>(
    known.map((row) => [
      row.nodeId,
      {
        kind: row.kind as NodeKind,
        predicate: row.predicate,
        title: row.title,
        value: row.value,
        said: row.revision,
        roles: row.roles,
      },
    ]),
  );
  /** The node each name the answer chose stands for. */
  const refs = new Map<string, string>();
  const changes: Change[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();

  const targetOf = (name: string, state: Held) =>
    state.roles.find((role) => role.name === name)?.target;
  /** The state node of the slot: the same predicate about the same subject and, for a relationship, the same other person. */
  function slot(
    predicate: string,
    subject: string,
    qualifier: string | undefined,
  ): string | undefined {
    for (const [id, state] of held) {
      if (
        state.kind === 'state' &&
        state.predicate === predicate &&
        targetOf('subject', state) === subject &&
        targetOf('qualifier', state) === qualifier
      )
        return id;
    }
    return undefined;
  }

  function add(change: Change, kind: NodeKind, predicate: string): void {
    changes.push(change);
    held.set(change.nodeId, {
      kind,
      predicate,
      title: change.title,
      value: change.value,
      said: { change: changes.length - 1 },
      roles: change.roles,
    });
  }

  batch.forEach((line, index) => {
    const item = listed[index];
    const observations: unknown[] =
      isRecord(item) && Array.isArray(item.observations) ? item.observations : [];
    observations.forEach((raw, place) => {
      const drop = (why: string) => void dropped.push(`${line.id}#${place + 1}: ${why}`);
      if (!isRecord(raw)) return drop('not an object');
      const type = oneLine(raw.type);
      const predicate = type === 'state' ? oneLine(raw.predicate) : type;
      const rules = ROLES[type === 'state' ? `state:${predicate}` : type] as
        | Record<string, RoleRule>
        | undefined;
      if (!rules) return drop(`unknown type ${type}${type === 'state' ? `:${predicate}` : ''}`);

      const quoted = typeof raw.quote === 'string' ? raw.quote : '';
      const found = locate(line.text, quoted);
      if (!found)
        return drop(
          `the excerpt ${JSON.stringify(Array.from(quoted).slice(0, 40).join(''))} is not in the line`,
        );
      const span = { pos: line.pos, hash: line.hash, ...found };

      const title = oneLine(raw.title);
      const body = oneLine(raw.body);
      if (!title || !body || size(title) > TITLE_LIMIT || size(body) > BODY_LIMIT)
        return drop('no title or sentence of the length asked for');
      if (/\[\/?기억\]/.test(title + body)) return drop('the sentence holds a reminder mark');

      const roles: RoleDraft[] = [];
      for (const each of Array.isArray(raw.roles) ? (raw.roles as unknown[]) : []) {
        if (!isRecord(each)) return drop('a role is not an object');
        const name = oneLine(each.name);
        const rule = rules[name] as RoleRule | undefined;
        const given = oneLine(each.target);
        const target = refs.get(given) ?? given;
        const node = held.get(target);
        if (!rule) return drop(`${type} takes no role ${name}`);
        if (!node) return drop(`role ${name} names ${given}, which is not known at this line`);
        if (!rule.kinds.includes(node.kind)) return drop(`role ${name} cannot be a ${node.kind}`);
        if (roles.some((role) => role.name === name && (!rule.many || role.target === target)))
          return drop(`role ${name} is given twice`);
        roles.push(rule.exact ? { name, target, exact: node.said } : { name, target });
      }
      const missing = Object.keys(rules).find(
        (name) => rules[name].required && !roles.some((role) => role.name === name),
      );
      if (missing) return drop(`role ${missing} is missing`);

      const key = [
        span.pos,
        span.lo,
        span.hi,
        type,
        predicate,
        ...roles.map((role) => `${role.name}=${role.target}`).sort(),
      ].join('|');
      if (seen.has(key)) return;
      seen.add(key);

      const cues = (Array.isArray(raw.cues) ? (raw.cues as unknown[]) : [])
        .flatMap((cue) => {
          const kind = isRecord(cue) ? oneLine(cue.kind) : '';
          const term = isRecord(cue) ? oneLine(cue.term) : '';
          return CUE_KINDS.includes(kind) && term && size(term) <= CUE_LIMIT
            ? [{ kind: kind as CueKind, term }]
            : [];
        })
        .slice(0, CUES);
      const audience = raw.secret === true ? ('restricted' as const) : ('public' as const);
      const ref = oneLine(raw.ref);
      const content = { audience, title, body, roles, cues, span };

      if (type !== 'state') {
        const nodeId = makeId();
        add(
          { nodeId, create: { kind: type as NodeKind, predicate }, value: null, ...content },
          type as NodeKind,
          predicate,
        );
        if (ref) refs.set(ref, nodeId);
        // A promise starts open, on the excerpt that makes it.
        if (type === 'promise')
          add(
            {
              nodeId: makeId(),
              create: { kind: 'state', predicate: 'phase' },
              audience,
              title: `${title} · open`,
              body,
              value: 'open',
              roles: [{ name: 'subject', target: nodeId }],
              cues: [],
              span,
            },
            'state',
            'phase',
          );
        return;
      }

      const subject = roles.find((role) => role.name === 'subject')?.target || '';
      const valueRole = VALUE_ROLE[predicate] as string | undefined;
      const value = valueRole
        ? roles.find((role) => role.name === valueRole)?.target || ''
        : oneLine(raw.value);
      if (!value || size(value) > VALUE_LIMIT) return drop('the state has no value');
      const existing = slot(
        predicate,
        subject,
        roles.find((role) => role.name === 'qualifier')?.target,
      );
      const before = existing ? held.get(existing) : undefined;
      if (predicate === 'phase') {
        if (!before) return drop('the promise has no phase to move from');
        if (before.value === value) return;
        if (
          CLOSED_PHASES.includes(before.value || '') ||
          !((NEXT_PHASES[before.value || ''] as readonly string[] | undefined) || []).includes(
            value,
          )
        )
          return drop(`a promise cannot move from ${before.value} to ${value}`);
      } else if (before?.value === value) {
        return;
      }
      const nodeId = existing || makeId();
      const stated =
        predicate === 'phase'
          ? { ...content, title: `${held.get(subject)?.title || title} · ${value}` }
          : content;
      add(
        {
          nodeId,
          ...(existing ? {} : { create: { kind: 'state' as const, predicate } }),
          value,
          ...stated,
        },
        'state',
        predicate,
      );
      if (ref) refs.set(ref, nodeId);
    });
  });
  const said = Array.from(changes.length ? oneLine(parsed.summary) : '');
  const summary =
    said.length > SUMMARY_LIMIT ? `${said.slice(0, SUMMARY_LIMIT - 1).join('')}…` : said.join('');
  return { changes, dropped, summary };
}
