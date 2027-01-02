// The images the gallery leaves out: those whose host answered 404, since a template often makes
// addresses the author never uploaded, and those that repeat an image before them in their group,
// since authors upload one picture under several codes. An address stays left out for as long as the
// app runs, so the app's next start asks for a missing one again. Any other failure may pass, and
// keeps the image's place.
//
// Repeats are files with the same bytes. Crack's image component writes each file it downloads to
// its disk cache before it draws it, so the file is read from there once the image has loaded, and
// the host gets no second request.
import { base64Of, nativeBinary } from '../../lib/binary.ts';
import { useSyncExternalStore } from '../../lib/react.ts';
import type { CrackImage } from './image.ts';
import type { GalleryImage } from './template.ts';

/** How long, in ms, images found left out together wait to leave the screens in one pass. */
const SETTLE = 100;

/**
 * What the two image components say of a 404: Crack's own passes on the message of
 * Coil's HttpException, and React Native's that of Fresco's OkHttpNetworkFetcher, which goes on
 * with the status text and the address.
 */
const NOT_FOUND = /^(?:HTTP 404$|Unexpected HTTP code Response\{protocol=[^,]*, code=404,)/;

const missing = new Set<string>();
/** The SHA-256 of each loaded image's file by address, or undefined while it is read. */
const hashes = new Map<string, string | undefined>();
let reading: Promise<void> = Promise.resolve();
let changes = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function changed(): void {
  timer ??= setTimeout(() => {
    timer = undefined;
    changes++;
    listeners.forEach((listener) => listener());
  }, SETTLE);
}

/** Whether the error of an image component is a 404. */
export const isNotFound = (error: unknown): boolean =>
  typeof error === 'string' && NOT_FOUND.test(error);

/** Leaves the image out of every screen. */
export function markMissing(url: string): void {
  missing.add(url);
  changed();
}

async function readHash(url: string, Image: CrackImage): Promise<void> {
  const path = await Image.getCachePathAsync(url);
  if (!path) {
    hashes.delete(url);
    return;
  }
  const file = await fetch(`file://${path}`);
  const hash = await nativeBinary().sha256(await base64Of(await file.blob()));
  const repeats = [...hashes.values()].includes(hash);
  hashes.set(url, hash);
  if (repeats) {
    changed();
  }
}

/** Compares an image Crack's component has loaded with the others. One at a time, since each file is held in memory. */
export function markLoaded(url: string, Image: CrackImage): void {
  if (hashes.has(url)) {
    return;
  }
  hashes.set(url, undefined);
  // A file the cache has dropped is compared when its image loads again, and keeps its place until then.
  reading = reading.then(() => readHash(url, Image)).catch(() => void hashes.delete(url));
}

/**
 * A hook: picks the images to show of a group, in order, without the missing ones and the repeats of
 * one before them, except `kept`. An image `hides` blurs is never a repeat, since merging would tell
 * what it shows. The screen draws again as more are found.
 */
export function usePresent(
  hides: (url: string) => boolean,
): (images: ReadonlyArray<GalleryImage>, kept?: GalleryImage) => Array<GalleryImage> {
  useSyncExternalStore(subscribe, () => changes);
  return (images, kept) => {
    const shown = new Set<string>();
    return images.filter((image) => {
      if (missing.has(image.url)) {
        return false;
      }
      const hash = hides(image.url) ? undefined : hashes.get(image.url);
      if (hash === undefined) {
        return true;
      }
      const repeats = shown.has(hash);
      shown.add(hash);
      return !repeats || image === kept;
    });
  };
}
