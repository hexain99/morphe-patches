// What the steps of one save share: requests, progress, and stopping.
import type { AbortSignalLike } from '@azure/abort-controller';
import { statusOf } from '../../lib/crack-chat.ts';
import type { CrackRequest } from '../../lib/crack-chat.ts';
import { sleep } from '../../lib/util.ts';

export interface Job {
  signal: AbortSignalLike;
  /** Throws once the user stopped the save. */
  check(): void;
  /** Waits, and then checks. */
  pause(ms: number): Promise<void>;
  /** Tells the user what the save is doing, and how much of it is done, from 0 to 1, when that is known. */
  notify(step: string, detail: string, portion?: number): void;
  /** Reads from Crack's chat API, and again when it fails in a way that may pass. */
  request<Answer>(path: string, params?: Record<string, unknown>): Promise<Answer>;
  statusOf(error: unknown): number;
}

/** What a stopped save throws. */
export const STOPPED = new Error('stopped');

/** An error whose message is for the user as it is. */
export function userError(message: string): Error {
  return Object.assign(new Error(message), { forUser: true });
}

export const isUserError = (error: unknown): error is Error =>
  error instanceof Error && 'forUser' in error;

const TEMPORARY = new Set([0, 408, 429, 500, 502, 503, 504, 520]);
const ATTEMPTS = 3;

export function createJob(
  signal: AbortSignalLike,
  request: CrackRequest,
  notify: Job['notify'],
): Job {
  const job: Job = {
    signal,
    check() {
      if (signal.aborted) {
        throw STOPPED;
      }
    },
    async pause(ms) {
      await sleep(ms);
      job.check();
    },
    notify,
    async request<Answer>(path: string, params?: Record<string, unknown>) {
      for (let attempt = 1; ; attempt++) {
        job.check();
        try {
          const answer = await request<Answer>('CrackGen', 'get', path, params);
          job.check();
          return answer;
        } catch (error) {
          job.check();
          const status = statusOf(error);
          if (attempt === ATTEMPTS || !TEMPORARY.has(status)) {
            throw error;
          }
          await job.pause(500 * 2 ** (attempt - 1) * (status === 429 ? 4 : 1));
        }
      }
    },
    statusOf,
  };
  return job;
}
