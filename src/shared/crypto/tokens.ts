import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Bytes } from './bytes.js';

// Makes a random, URL-safe token with a readable prefix and 256 bits of randomness.
export function generateToken(prefix: string, bytes = 32): string {
  return `${prefix}_${randomBytes(bytes).toString('base64url')}`;
}

// The SHA-256 hash of a random token. This hash is all we store.
export function hashToken(token: string): Bytes {
  return createHash('sha256').update(token, 'utf8').digest();
}

// Compares two hashes in constant time, so timing gives nothing away.
export function digestsEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
