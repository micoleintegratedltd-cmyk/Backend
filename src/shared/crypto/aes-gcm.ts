import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Bytes } from './bytes.js';
import { CryptoError } from './errors.js';

export const NONCE_LENGTH = 12;
export const TAG_LENGTH = 16;

// Encrypts with AES-256-GCM and returns nonce ‖ ciphertext ‖ tag. `aad` isn't encrypted, but it's protected
// from tampering.
export function seal(key: Buffer, plaintext: Buffer, aad: Buffer): Bytes {
  const nonce = randomBytes(NONCE_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LENGTH });
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]);
}

// Decrypts what `seal` produced. Throws CryptoError if the key, data or aad don't match.
export function open(key: Buffer, sealed: Uint8Array, aad: Buffer): Bytes {
  if (sealed.length < NONCE_LENGTH + TAG_LENGTH) {
    throw new CryptoError('malformed_ciphertext', 'Ciphertext is too short.');
  }
  const nonce = sealed.subarray(0, NONCE_LENGTH);
  const tag = sealed.subarray(sealed.length - TAG_LENGTH);
  const body = sealed.subarray(NONCE_LENGTH, sealed.length - TAG_LENGTH);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LENGTH });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new CryptoError('decrypt_failed', 'Ciphertext failed authentication.');
  }
}
