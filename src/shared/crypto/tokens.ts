import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Bytes } from './bytes.js';

/** Generates an opaque, URL-safe random token with a readable prefix (256 bits of entropy). */
export function generateToken(prefix: string, bytes = 32): string {
  return `${prefix}_${randomBytes(bytes).toString('base64url')}`;
}

/** SHA-256 of a high-entropy token; only this digest is stored. */
export function hashToken(token: string): Bytes {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Constant-time comparison of two digests. */
export function digestsEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
