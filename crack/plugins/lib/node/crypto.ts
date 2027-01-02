// What `node:crypto` gives a bundled Node.js library, as far as the library uses it (build.mjs
// puts this file in its place).
export { v4 as randomUUID } from '@lukeed/uuid/secure';

/**
 * The quota module imports it for an account key the plugin never asks for, so a call is a
 * mistake. Hermes has no hash of its own to give it.
 */
export function createHash(): never {
  throw new Error('createHash is not available on Hermes');
}

/** Secure random bytes, from Java, at once. */
export const randomBytes = (count: number): Uint8Array =>
  new Uint8Array(palace.native.randomBytesSync(count));
