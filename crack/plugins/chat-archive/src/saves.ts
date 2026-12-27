// The saves that are running or have ended, one for each chat. A save goes on after its screen
// closes, and the screen shows it again when it opens for the same chat.
import { uid } from 'uid/single';
import { keepRunning } from '../../lib/background.ts';
import type { ScreenChat } from '../../lib/chat-screen.ts';
import { showToast } from '../../lib/crack.ts';
import { BASES, payload, statusOf } from '../../lib/crack-chat.ts';
import type { CrackRequest } from '../../lib/crack-chat.ts';
import { cursorTrail, errorMessage, formatCount, isRecord, text } from '../../lib/util.ts';
import { ARCHIVE_END, archivePicture, archiveStart, toArchive } from './archive.ts';
import type { Memories, Memory } from './archive.ts';
import { downloadImage, imagesIn } from './images.ts';
import { createJob, isUserError, STOPPED, userError } from './job.ts';
import type { Job } from './job.ts';
import type { Settings } from './settings.ts';
import { readTurns } from './timeline.ts';
import type { Range } from './timeline.ts';

export interface SaveRequest {
  chat: ScreenChat;
  range: Range;
  /** The file's name without .html, or '' for one made of the chat's name, the range, and the time. */
  fileName: string;
  settings: Settings;
}

/** What a file holds, as rows of a label and a value. */
type Summary = Array<[label: string, value: string]>;

export type Save =
  | { state: 'running'; step: string; detail: string; portion?: number }
  /** The file is whole but for what `warnings` name, and waits for the user to keep it or try again. */
  | { state: 'incomplete'; summary: Summary; warnings: Array<string> }
  | { state: 'saved'; summary: Summary; place: string }
  | { state: 'failed'; message: string };

export interface Saves {
  get: (chatId: string) => Save | undefined;
  subscribe: (listener: () => void) => () => void;
  start: (request: SaveRequest) => void;
  /** Stops a chat's save, or forgets one that ended, with its file unless that was kept. */
  discard: (chatId: string) => void;
  /** Keeps the file of an incomplete save. */
  keep: (chatId: string) => void;
  /** Stops every save. */
  stop: () => void;
}

/** Where files are written before they are whole, under the app's files. */
const DIRECTORY = 'crack-inject/chat-archive';
const MIME_TYPE = 'text/html';
const DOWNLOADS_AT_ONCE = 3;
const MEMORY_PAGE_SIZE = 20;

export const MEMORY_LABELS = { long: '장기기억', short: '단기기억', note: '유저노트' };

const formatSize = (bytes: number) =>
  bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** A name Android takes for a file. */
const safeName = (name: string) =>
  name
    .trim()
    .replace(/\.html?$/i, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .slice(0, 100)
    .replace(/[. ]+$/, '') || 'C4';

function defaultName(title: string, range: Range, at: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  const description =
    range.scope === 'all'
      ? ''
      : range.scope === 'recent'
        ? `최근 ${range.count}턴`
        : `${range.scope === 'lastRange' ? '최신순 ' : ''}${range.start}–${range.end}턴`;
  return [title.slice(0, 55), description, `${day}-${time}`].filter(Boolean).join(' · ');
}

function describe(error: unknown): string {
  if (isUserError(error)) {
    return error.message;
  }
  const status = statusOf(error);
  if (status === 401) {
    return '크랙 로그인이 만료됐습니다. 다시 로그인해 주세요.';
  }
  if (status === 403) {
    return '현재 계정으로 이 자료를 읽을 수 없습니다.';
  }
  if (status === 429) {
    return '요청이 많습니다. 잠시 후 다시 시도하세요.';
  }
  return status
    ? `크랙 요청 실패 (HTTP ${status})`
    : `저장 중 문제가 발생했습니다. ${errorMessage(error).slice(0, 120)}`;
}

/** The chat's name and user note, from its room. */
async function readRoom(job: Job, chat: ScreenChat): Promise<{ title: string; note: string }> {
  const room = payload(
    await job.request(BASES[chat.kind](chat.chatId)),
    (value): value is Record<string, unknown> => value._id != null,
  );
  if (!room) {
    throw userError('채팅방 정보를 읽을 수 없습니다.');
  }
  const places = [room.story, room.character, room].filter(isRecord);
  const names = [...places.slice(0, -1).map((place) => text(place.name)), text(room.title)];
  const note = places.map((place) => place.userNote).find((each) => each != null);
  return {
    title: names.map((name) => name.trim()).find(Boolean) ?? '크랙 대화',
    note: isRecord(note) ? text(note.content) : text(note),
  };
}

const isSummaryPage = (
  value: Record<string, unknown>,
): value is { summaries: Array<unknown>; nextCursor?: unknown } => Array.isArray(value.summaries);

/** One kind of Crack's memory of the chat, oldest first. A character chat has one list, without kinds. */
async function readMemory(
  job: Job,
  chat: ScreenChat,
  kind: 'long' | 'short',
): Promise<Array<Memory>> {
  const label = MEMORY_LABELS[kind];
  const follow = cursorTrail();
  const memories: Array<Memory> = [];
  let cursor: unknown;
  do {
    if (cursor) {
      follow(cursor);
      await job.pause(160);
    }
    const params =
      chat.kind === 'character'
        ? undefined
        : {
            limit: MEMORY_PAGE_SIZE,
            type: `${kind}Term`,
            orderBy: 'newest',
            ...(kind === 'long' ? { filter: 'all' } : null),
            ...(cursor ? { cursor } : null),
          };
    const page = payload(
      await job.request(`${BASES[chat.kind](chat.chatId)}/summaries`, params),
      isSummaryPage,
    );
    if (!page) {
      throw userError('응답 형식을 인식하지 못했습니다.');
    }
    for (const item of page.summaries.filter(isRecord)) {
      if (text(item.summary) || text(item.title)) {
        memories.push({ title: text(item.title) || label, body: text(item.summary) });
      }
    }
    job.notify(`${label} 읽는 중`, `${formatCount(memories.length)}개`);
    cursor = chat.kind === 'character' ? null : page.nextCursor;
  } while (cursor);
  return memories.reverse();
}

/** A save whose file is written. */
interface Written {
  path: string;
  name: string;
  summary: Summary;
  warnings: Array<string>;
}

/** Reads the chat and hands its archive to `append`, piece by piece. */
async function write(
  job: Job,
  request: SaveRequest,
  append: (piece: string) => Promise<void>,
): Promise<Omit<Written, 'path'>> {
  const { chat, range, settings } = request;
  const warnings: Array<string> = [];
  job.notify('채팅방 확인 중', '현재 채팅방의 대화와 선택한 자료를 읽습니다.');
  const { title, note } = await readRoom(job, chat);
  const turns = await readTurns(job, chat, range);
  const archive = toArchive(title, turns, settings.chunk);

  const memory: Memories = {};
  for (const kind of ['long', 'short'] as const) {
    if (!settings[kind] || (kind === 'short' && chat.kind === 'character')) {
      continue;
    }
    try {
      memory[kind] = await readMemory(job, chat, kind);
    } catch (error) {
      if (error === STOPPED) {
        throw error;
      }
      warnings.push(`${MEMORY_LABELS[kind]} 제외 · ${describe(error)}`);
    }
  }
  if (settings.note) {
    memory.note = note ? [{ title: MEMORY_LABELS.note, body: note }] : [];
  }

  const count = archive.messages.length;
  job.notify('이미지 주소 확인 중', `${formatCount(count)}개 메시지`);
  await job.pause(0);
  const addresses = new Set<string>();
  for (let at = 0; at < count; at += 200) {
    imagesIn(archive.messages.slice(at, at + 200).map(({ raw }) => raw)).forEach((address) =>
      addresses.add(address),
    );
    await job.pause(0);
  }

  let size = 0;
  for (const piece of archiveStart(archive, memory, addresses.size, settings)) {
    await append(piece);
    size += piece.length;
  }

  let failed = 0;
  let redrawn = 0;
  if (settings.embed && addresses.size) {
    const waiting = [...addresses];
    let finished = 0;
    const report = () =>
      job.notify(
        '이미지 저장 중',
        `${finished} / ${addresses.size}개 · ${formatSize(size)}${failed ? ` · 실패 ${failed}개` : ''}`,
        finished / addresses.size,
      );
    const work = async () => {
      for (let address = waiting.shift(); address; address = waiting.shift()) {
        const picture = await downloadImage(address, job.signal);
        job.check();
        if (picture) {
          const piece = archivePicture(address, picture.data);
          await append(piece);
          size += piece.length;
          redrawn += Number(picture.redrawn);
        } else {
          failed++;
        }
        finished++;
        report();
      }
    };
    report();
    await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, work));
  }
  if (failed) {
    warnings.push(`이미지 ${failed}개를 받지 못해 본문에 원본 주소를 남겼습니다.`);
  }
  await append(ARCHIVE_END);
  job.check();

  const embedded = settings.embed ? addresses.size - failed : 0;
  const saved = turns.filter(({ turn }) => turn > 0).length;
  const summary: Summary = [
    ['대화', `${formatCount(saved)}턴 · ${formatCount(count)}개 메시지`],
    ['이미지', `${embedded}개 저장 · ${addresses.size - embedded}개 주소`],
  ];
  if (redrawn) {
    summary.push(['게시판 이미지', `${redrawn}개는 주소의 글과 댓글로 복원`]);
  }
  if (memory.long) {
    summary.push([MEMORY_LABELS.long, `${formatCount(memory.long.length)}개`]);
  }
  if (memory.short) {
    summary.push([MEMORY_LABELS.short, `${formatCount(memory.short.length)}개`]);
  }
  if (memory.note) {
    summary.push([MEMORY_LABELS.note, memory.note.length ? '포함' : '내용 없음']);
  }
  return {
    name: `${safeName(request.fileName || defaultName(title, range, new Date()))}.html`,
    summary,
    warnings,
  };
}

export function createSaves(request: CrackRequest, logger: PalaceLogger): Saves {
  const saves = new Map<string, Save>();
  /** The saves that still run, by chat. */
  const running = new Map<string, AbortController>();
  /** The files of incomplete saves, by chat. */
  const kept = new Map<string, Written>();
  const listeners = new Set<() => void>();

  function show(chatId: string, save: Save | undefined) {
    if (save) {
      saves.set(chatId, save);
    } else {
      saves.delete(chatId);
    }
    listeners.forEach((listener) => listener());
  }

  const remove = (path: string) => palace.native.deleteFile(path).catch(() => false);

  // What a save left behind when the app closed.
  void palace.native
    .listFiles(DIRECTORY)
    .then((names) => Promise.all((names ?? []).map((name) => remove(`${DIRECTORY}/${name}`))))
    .catch((error: unknown) => logger.warn(`Cannot clean up: ${errorMessage(error)}`));

  async function deliver(chatId: string, { path, name, summary }: Written) {
    try {
      const place = await palace.native.moveFileToDownloads(path, name, MIME_TYPE);
      show(chatId, { state: 'saved', summary, place });
      showToast(`대화 보관 완료 — ${place}`, 'ok');
    } catch (error) {
      logger.error(`Cannot save ${name}: ${errorMessage(error)}`);
      await remove(path);
      show(chatId, { state: 'failed', message: 'Download 폴더에 저장하지 못했습니다.' });
    }
  }

  async function run(save: SaveRequest, controller: AbortController) {
    const { chatId } = save.chat;
    const path = `${DIRECTORY}/${uid()}.html`;
    const hold = keepRunning('대화 보관 중');
    const job = createJob(controller.signal, request, (step, detail, portion) => {
      if (controller.signal.aborted) {
        return;
      }
      show(chatId, { state: 'running', step, detail, portion });
      hold.progress(
        `${step} · ${detail}`,
        portion === undefined ? 0 : Math.round(portion * 100),
        portion === undefined ? 0 : 100,
      );
    });
    // One piece after another, also when several pictures arrive together.
    let writing = Promise.resolve();
    const append = (piece: string) => {
      writing = writing.then(() => {
        job.check();
        return palace.native.appendFile(path, piece);
      });
      return writing;
    };
    try {
      const written = { path, ...(await write(job, save, append)) };
      running.delete(chatId);
      if (written.warnings.length) {
        kept.set(chatId, written);
        show(chatId, { state: 'incomplete', ...written });
        showToast('일부 항목을 받지 못했습니다 — 대화 보관 화면에서 확인하세요.', 'error');
      } else {
        await deliver(chatId, written);
      }
    } catch (error) {
      const stopped = controller.signal.aborted;
      // No piece starts after this, and the one being written ends before the file goes, so that
      // none writes it anew.
      controller.abort();
      await writing.catch(() => {});
      await remove(path);
      if (stopped) {
        return;
      }
      running.delete(chatId);
      logger.error(
        `Cannot archive chat ${chatId}: ${error instanceof Error && error.stack ? error.stack : String(error)}`,
      );
      show(chatId, { state: 'failed', message: describe(error) });
      showToast('대화를 보관하지 못했습니다', 'error');
    } finally {
      hold.release();
    }
  }

  function discard(chatId: string) {
    running.get(chatId)?.abort();
    running.delete(chatId);
    const file = kept.get(chatId);
    if (file) {
      kept.delete(chatId);
      void remove(file.path);
    }
    show(chatId, undefined);
  }

  return {
    get: (chatId) => saves.get(chatId),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start(save) {
      const { chatId } = save.chat;
      if (running.has(chatId)) {
        return;
      }
      discard(chatId);
      const controller = new AbortController();
      running.set(chatId, controller);
      show(chatId, { state: 'running', step: '준비 중', detail: '' });
      void run(save, controller);
    },
    discard,
    keep(chatId) {
      const file = kept.get(chatId);
      if (file) {
        kept.delete(chatId);
        show(chatId, { state: 'running', step: '파일 저장 중', detail: '' });
        void deliver(chatId, file);
      }
    },
    stop: () => [...running.keys(), ...kept.keys()].forEach(discard),
  };
}
