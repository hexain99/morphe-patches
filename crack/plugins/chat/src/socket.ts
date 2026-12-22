// Holds the message Crack is about to send until its plan is ready. Both chat products send with
// Socket.IO: socket.emit("send", { chatId, message, prevMessageId, ... }, ack). A message whose plan
// needs no waiting goes out in the same call, as Crack made it. Any other is held and goes out
// once, with the planned text in place of the typed one and everything else as Crack passed it.
// A plan is confirmed in the call that sends it, so what a chat switched off while its message was
// held does not go out with it.
// Messages of one chat leave in the order they were typed; chats do not wait for each other.
// Every other event passes through.
//
// Crack's server answers a stored message with "userMessageCreated" and the message's ID. A message
// that went out with blocks is matched to that event by its text, recorded with what it holds
// (messages.ts), and each of its blocks is then told once that it is stored. The server then sends
// "characterMessageGenerating" with each piece of the reply and "characterMessageGenerated" when
// the reply is written, which is when blocks leave their messages.
//
// A story chat's reroll is socket.emit("reroll", { chatId, ... }, ack), and a pull of the list or
// ▶ on an empty input is socket.emit("autoPlay", { chatId, ... }, ack). Neither names a message.
// Each is held while the message it answers is written for it, and its ack says whether Crack took
// it.
//
// Other plugins do not hook the socket themselves: what happens on it is told to the listeners of
// `onEvent`, each time after the records here are up to date, so a listener and a block's `stored`
// never race.
//
// When the plugin stops, the messages still held go out at once, as typed and in the order typed.
// One that already went out with blocks is still matched to its stored message, for a while, so
// what it holds is recorded and taken out after the next start; nothing else is followed any more.
//
// The socket cannot ask the player anything. A message a problem holds goes out as typed, with a
// warning: the composer is where a held message stays in the input.
import type { ChatEvent, Draft, Room } from './api.ts';
import type { Plan } from './coordinator.ts';
import type { Messages } from './messages.ts';
import { errorMessage, isFunction, isRecord } from '../../lib/util.ts';

type Emit = (...args: Array<unknown>) => unknown;

export interface SocketDeps {
  send(draft: Draft): Plan | Promise<Plan>;
  /** The plan as it may leave now. Must not throw. */
  confirm(plan: Plan): Plan;
  messages: Pick<
    Messages,
    'sending' | 'turn' | 'stored' | 'chunk' | 'replied' | 'entered' | 'reroll' | 'rerolled'
  >;
  warn(message: string): void;
}

export interface SocketHooks {
  /**
   * The replacement for Socket.prototype.emit, in the shape palace.patcher.instead takes: `this` is
   * the socket, `emit` continues to the real function.
   */
  emit: (this: unknown, args: Array<unknown>, emit: Emit) => unknown;
  /** What to call with the arguments of Socket.prototype.emitEvent, an event from the server, on the socket. */
  received: (this: unknown, args: Array<unknown>) => void;
  /** Calls back with what happens in the chats on the socket. Returns the undo. */
  onEvent: (listener: (event: ChatEvent) => void) => () => void;
  /**
   * Sends the held messages as typed and holds no more. Calls `done` once `received` has nothing
   * left to match: at once, when every message that went out with blocks is stored, or after
   * `RECEIPT_MS`.
   */
  stop: (done: () => void) => void;
}

const MESSAGE_STORED = 'userMessageCreated';
const REPLY_PIECE = 'characterMessageGenerating';
const REPLY_FINISHED = 'characterMessageGenerated';
/** How many messages of one chat wait for their stored message at most. One Crack refused never gets one. */
const AWAITED = 4;
/** How long a stopped plugin still waits for the stored messages of what went out with blocks. */
export const RECEIPT_MS = 30_000;

/** A message that went out with blocks, until Crack says it is stored. */
interface Attempt {
  original: string;
  composition: NonNullable<Plan['composition']>;
  cleanup: Plan['cleanup'];
}

/** The arguments after an event's payload, with its ack, if any, also telling `answered` whether the server took the event. */
function withAnswer(rest: Array<unknown>, answered: (accepted: boolean) => void): Array<unknown> {
  const ack = rest.findIndex((each) => typeof each === 'function');
  const answer = rest[ack];
  if (!isFunction(answer)) {
    return rest;
  }
  const wrapped = rest.slice();
  wrapped[ack] = function (this: unknown, ...results: Array<unknown>) {
    const [result] = results;
    answered(isRecord(result) && result.result === 'success');
    return answer.apply(this, results);
  };
  return wrapped;
}

/** The chat a socket serves. Character chats use their own namespace; episode chats use "/v3/chats". */
const kindOf = (socket: unknown): Room['kind'] =>
  isRecord(socket) && typeof socket.nsp === 'string' && /character/i.test(socket.nsp)
    ? 'character'
    : 'episode';

export function createSocketHooks(deps: SocketDeps): SocketHooks {
  /** For each chat with held messages, what resolves when the last of them has gone out. */
  const leaving = new Map<string, Promise<void>>();
  const awaited = new Map<string, Array<Attempt>>();
  /** The chat each socket entered. A character chat's events do not all name their chat. */
  const entered = new WeakMap<object, string>();
  const listeners = new Set<(event: ChatEvent) => void>();
  /** For each held message, in the order typed, what sends it as typed. */
  const held = new Set<() => void>();
  let stopped = false;
  /** Called when a stopped plugin's last awaited message is stored. */
  let drained = () => {};
  const publish = (event: ChatEvent) => {
    if (stopped) {
      return;
    }
    listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        deps.warn(`A plugin could not follow a chat's ${event.kind}: ${errorMessage(error)}`);
      }
    });
  };

  const guarded = (what: string, run: () => void) => {
    try {
      run();
    } catch (error) {
      deps.warn(`Following ${what} failed: ${errorMessage(error)}`);
    }
  };

  function received(this: unknown, args: Array<unknown>): void {
    const [event, payload] = args;
    if (
      (event !== MESSAGE_STORED && event !== REPLY_PIECE && event !== REPLY_FINISHED) ||
      (stopped && event !== MESSAGE_STORED) ||
      !isRecord(payload) ||
      !isRecord(payload.data)
    ) {
      return;
    }
    const { _id: messageId, content, chatId: named, chunk } = payload.data;
    const chatId =
      typeof named === 'string' && named ? named : isRecord(this) ? entered.get(this) : undefined;
    if (chatId === undefined) {
      return;
    }
    const room: Room = { chatId, kind: kindOf(this) };
    if (event === REPLY_PIECE) {
      if (typeof chunk === 'string' && chunk.trim()) {
        guarded('a piece of a reply', () => deps.messages.chunk(room));
      }
      return;
    }
    if (event === REPLY_FINISHED) {
      guarded('a reply', () => deps.messages.replied(room));
      const ok = payload.result == null || payload.result === 'success';
      return publish({ kind: 'replied', room, ok, data: payload.data });
    }
    if (typeof messageId !== 'string' || typeof content !== 'string') {
      return;
    }
    guarded('a stored message', () => deps.messages.turn(room, messageId));
    recorded(room, messageId, content);
    publish({ kind: 'stored', room, messageId, content });
    if (stopped && !awaited.size) {
      drained();
    }
  }

  /** Records what the stored message holds, when it went out with blocks, and tells each block. */
  function recorded(room: Room, messageId: string, content: string): void {
    const { chatId } = room;
    const waiting = awaited.get(chatId);
    // Crack's server trims the message it stores.
    const at = waiting?.findIndex((each) => each.composition.text.trim() === content.trim()) ?? -1;
    if (!waiting || at < 0) {
      return;
    }
    const [attempt] = waiting.splice(at, 1);
    if (!waiting.length) {
      awaited.delete(chatId);
    }
    guarded('a stored message', () =>
      deps.messages.stored(
        room,
        messageId,
        content,
        attempt.original,
        attempt.composition,
        attempt.cleanup,
      ),
    );
    const { blocks } = attempt.composition;
    for (const placed of blocks) {
      try {
        placed.block.stored?.({ kind: 'send', messageId });
      } catch (error) {
        deps.warn(`${placed.id} could not take note of its stored block: ${errorMessage(error)}`);
      }
    }
  }

  function emit(this: unknown, args: Array<unknown>, emit: Emit): unknown {
    if (stopped) {
      return emit(...args);
    }
    const [event, payload] = args;
    if (event === 'enter' && isRecord(payload) && isRecord(this)) {
      const entering = payload.chatId;
      if (typeof entering === 'string' && entering) {
        entered.set(this, entering);
        const room: Room = { chatId: entering, kind: kindOf(this) };
        guarded('a chat being entered', () => deps.messages.entered(room));
        publish({ kind: 'entered', room });
      }
    }
    if ((event === 'reroll' || event === 'autoPlay') && isRecord(payload)) {
      const answered = payload.chatId;
      if (typeof answered !== 'string' || !answered) {
        return emit(...args);
      }
      const room: Room = { chatId: answered, kind: kindOf(this) };
      publish({ kind: 'reroll', room, by: event });
      const holding = deps.messages.reroll(room, event);
      const rest = withAnswer(args.slice(2), (accepted) => {
        guarded(`the answer to a ${event}`, () => deps.messages.rerolled(room, accepted));
        publish({ kind: 'rerolled', room, by: event, accepted });
      });
      if (!holding) {
        return emit(event, payload, ...rest);
      }
      void holding
        .then(() => emit(event, payload, ...rest))
        .catch((error: unknown) => deps.warn(`Sending a ${event} failed: ${errorMessage(error)}`));
      // emit returns the socket.
      return this;
    }
    if (event !== 'send' || !isRecord(payload)) {
      return emit(...args);
    }
    const { chatId, message: original, prevMessageId } = payload;
    if (typeof chatId !== 'string' || !chatId || typeof original !== 'string' || !original) {
      return emit(...args);
    }

    const room: Room = { chatId, kind: kindOf(this) };
    const rest = withAnswer(args.slice(2), (accepted) => {
      if (!accepted) {
        publish({ kind: 'refused', room });
      }
    });
    const dispatch = (made: Plan | null): unknown => {
      const plan = made && deps.confirm(made);
      if (plan && !plan.composition) {
        const plugins = [...new Set(plan.problems.map((problem) => problem.pluginId))].join(', ');
        deps.warn(`Sending the message as typed: what was picked cannot go with it (${plugins})`);
      }
      const text = plan?.composition?.text ?? original;
      if (plan?.composition?.blocks.some((placed) => placed.block.stored)) {
        const waiting = (awaited.get(chatId) ?? []).filter(
          (each) => each.composition.text !== text,
        );
        waiting.push({
          original,
          composition: plan.composition,
          cleanup: plan.cleanup,
        });
        awaited.set(chatId, waiting.slice(-AWAITED));
      }
      guarded('a message going out', () => deps.messages.sending(room));
      return emit(event, text === original ? payload : { ...payload, message: text }, ...rest);
    };

    let planned: Plan | Promise<Plan> | null = null;
    try {
      planned = deps.send({
        kind: 'send',
        room,
        original,
        prevMessageId:
          typeof prevMessageId === 'string' && prevMessageId ? prevMessageId : undefined,
      });
    } catch (error) {
      deps.warn(`Planning the message failed, sending it as typed: ${errorMessage(error)}`);
    }
    const earlier = leaving.get(chatId);
    if (!earlier && !(planned instanceof Promise)) {
      return dispatch(planned);
    }

    const typed = () => {
      try {
        once(null);
      } catch (error) {
        deps.warn(`Sending the message failed: ${errorMessage(error)}`);
      }
    };
    const once = (made: Plan | null) => {
      if (held.delete(typed)) {
        dispatch(made);
      }
    };
    held.add(typed);
    const gone: Promise<void> = (earlier ?? Promise.resolve())
      .then(() => planned)
      .catch((error: unknown) => {
        deps.warn(`Planning the message failed, sending it as typed: ${errorMessage(error)}`);
        return null;
      })
      .then(once)
      .catch((error: unknown) => deps.warn(`Sending the message failed: ${errorMessage(error)}`))
      .then(() => {
        if (leaving.get(chatId) === gone) {
          leaving.delete(chatId);
        }
      });
    leaving.set(chatId, gone);
    // emit returns the socket.
    return this;
  }

  return {
    emit,
    received,
    onEvent(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop(done) {
      if (stopped) {
        return;
      }
      stopped = true;
      [...held].forEach((typed) => typed());
      if (!awaited.size) {
        return done();
      }
      const timer = setTimeout(() => drained(), RECEIPT_MS);
      drained = () => {
        drained = () => {};
        clearTimeout(timer);
        awaited.clear();
        done();
      };
    },
  };
}
