// Storing a corrected reply in place of the one it corrects, and putting the original back. Both
// only when the player asks, and only over the exact text they were shown: the stored reply is read
// again first, and when it reads otherwise by then, such as after an edit, it stays. What the player
// sends or rerolls meanwhile goes out after the save, so that the memories attached to the reply for
// that message and the save do not overwrite each other. A reply that already holds such memories is
// restored once they are out of it.
import type { Change } from '../check/passages.ts';
import type { CorrectionLog } from '../store/corrections.ts';
import { errorMessage } from '../../../lib/util.ts';

/** The stored replies of a story chat on Crack's server, and on screen. */
export interface StoredReplies {
  /** The reply as stored, or null when the chat does not hold it. Rejects when it cannot be read. */
  read(chatId: string, messageId: string): Promise<string | null>;
  /** Stores the reply's new text and shows it. */
  write(chatId: string, messageId: string, text: string): Promise<{ ok: boolean; error?: string }>;
  /** Keeps what the player sends or rerolls in the chat from going out until the promise settles. */
  hold(chatId: string, until: Promise<unknown>): void;
}

export interface Corrector {
  /** Makes the changes in the reply that reads as `reply`. Rejects, with why for the player, when it stays as it is. */
  apply(
    chatId: string,
    messageId: string,
    reply: string,
    changes: ReadonlyArray<Change>,
  ): Promise<void>;
  /**
   * Puts the text from before the correction back. Calls `waits` when the reply holds memories for a
   * message, and then does it once they are out. Rejects, with why for the player, when it stays as it is.
   */
  restore(chatId: string, messageId: string, waits: () => void): Promise<void>;
}

export interface CorrectorDeps {
  replies: StoredReplies;
  log: CorrectionLog;
  /** Whether the stored reply holds a plugin's text for a message going out. */
  holds(chatId: string, messageId: string, content: string): boolean;
  /** Calls back when what the chat's stored messages hold may have changed. Returns the undo. */
  onHeld(chatId: string, listener: () => void): () => void;
  /** The reply reads as `text` now. */
  written(chatId: string, messageId: string, text: string): void;
  warn(message: string): void;
}

/** Why a reply stays as it is once it reads otherwise, for the player. */
export const CHANGED = '그사이 답변이 바뀌어 그대로 두었습니다.';
const UNREAD = '크랙에서 답변을 읽지 못했습니다. 다시 시도해 주세요.';
const REFUSED = '크랙에 답변을 저장하지 못했습니다. 다시 시도해 주세요.';

/** Whether two texts of a reply are the same. Crack's server trims what it stores. */
export const sameReply = (a: string, b: string): boolean => a.trim() === b.trim();

export function createCorrector(deps: CorrectorDeps): Corrector {
  const { replies, log } = deps;
  /** The replies being restored, by chat and message. */
  const restoring = new Map<string, Promise<void>>();

  /**
   * Replaces the reply's text `from` with what `textOf` gives once the reply surely reads so, unless the
   * reply holds a message's memories now. Resolves to whether it did.
   */
  async function write(
    chatId: string,
    messageId: string,
    from: string,
    textOf: () => Promise<string> | string,
  ): Promise<boolean> {
    const stored = await replies.read(chatId, messageId).catch((error: unknown) => {
      deps.warn(`Cannot read the reply ${messageId} of chat ${chatId}: ${errorMessage(error)}`);
      throw new Error(UNREAD);
    });
    if (stored !== null && deps.holds(chatId, messageId, stored)) {
      return false;
    }
    if (stored === null || !sameReply(stored, from)) {
      throw new Error(CHANGED);
    }
    const to = await textOf();
    const answer = await replies.write(chatId, messageId, to);
    if (!answer.ok) {
      deps.warn(`Cannot store the reply ${messageId} of chat ${chatId}: ${answer.error}`);
      throw new Error(REFUSED);
    }
    deps.written(chatId, messageId, to);
    return true;
  }

  function held<T>(chatId: string, saving: Promise<T>): Promise<T> {
    replies.hold(chatId, saving);
    return saving;
  }

  async function restore(chatId: string, messageId: string, waits: () => void): Promise<void> {
    const record = log.of(chatId).get(messageId);
    if (!record) {
      throw new Error(CHANGED);
    }
    for (let first = true; ; first = false) {
      let undo = () => {};
      // Listened for before the read, so that memories leaving during it are not missed.
      const moved = new Promise<void>((resolve) => {
        undo = deps.onHeld(chatId, resolve);
      });
      try {
        if (
          await held(
            chatId,
            write(chatId, messageId, record.text, () => record.original),
          )
        ) {
          return await log.forget(chatId, messageId);
        }
        if (first) {
          waits();
        }
        await moved;
      } finally {
        undo();
      }
    }
  }

  return {
    apply: (chatId, messageId, reply, changes) =>
      held(
        chatId,
        // The original is kept before the reply changes, so it is never lost. It shows only on a reply that reads as corrected.
        write(
          chatId,
          messageId,
          reply,
          async () => (await log.save(chatId, messageId, reply, changes)).text,
        ).then((done) => {
          if (!done) {
            throw new Error(CHANGED);
          }
        }),
      ),
    restore(chatId, messageId, waits) {
      const key = `${chatId}:${messageId}`;
      const going = restoring.get(key);
      if (going) {
        return going;
      }
      const done = restore(chatId, messageId, waits).finally(() => restoring.delete(key));
      restoring.set(key, done);
      return done;
    },
  };
}
