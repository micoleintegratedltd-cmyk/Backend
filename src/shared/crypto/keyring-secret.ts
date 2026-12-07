import { randomBytes } from 'node:crypto';
import { CryptoError } from './errors.js';
import { Keyring } from './keyring.js';
import type { MasterKey } from './master-key.js';

interface KeyringDocument {
  v: 1;
  active: number;
  keys: { id: number; kem: string; key: string }[];
}

/**
 * The data-key ring as a single secret value: base64url JSON of data keys, each wrapped with the X-Wing master key.
 * It lives in the secrets manager next to (but separate from) the master seed, so neither secret alone reveals a key.
 */
export function openKeyringSecret(secret: string, master: MasterKey): Keyring {
  const doc = parse(secret);
  const keyring = new Keyring();
  for (const entry of doc.keys) {
    const wrapped = {
      kemCiphertext: Buffer.from(entry.kem, 'base64url'),
      wrappedKey: Buffer.from(entry.key, 'base64url'),
    };
    keyring.add(entry.id, master.unwrap(wrapped, entry.id), entry.id === doc.active);
  }
  if (keyring.activeKeyId === null)
    throw new CryptoError('no_active_key', 'The keyring secret names no active key.');
  return keyring;
}

/** Creates a keyring secret holding one fresh data key. */
export function createKeyringSecret(master: MasterKey): string {
  return encode({ v: 1, active: 1, keys: [wrapEntry(master, 1)] });
}

/** Returns the keyring secret with a new active data key appended; older keys stay for decryption. */
export function rotateKeyringSecret(
  secret: string,
  master: MasterKey,
): { secret: string; activeKeyId: number } {
  const doc = parse(secret);
  openKeyringSecret(secret, master);
  const id = Math.max(...doc.keys.map((entry) => entry.id)) + 1;
  return {
    secret: encode({ v: 1, active: id, keys: [...doc.keys, wrapEntry(master, id)] }),
    activeKeyId: id,
  };
}

function wrapEntry(master: MasterKey, id: number): KeyringDocument['keys'][number] {
  const wrapped = master.wrap(randomBytes(32), id);
  return {
    id,
    kem: wrapped.kemCiphertext.toString('base64url'),
    key: wrapped.wrappedKey.toString('base64url'),
  };
}

function encode(doc: KeyringDocument): string {
  return Buffer.from(JSON.stringify(doc)).toString('base64url');
}

function parse(secret: string): KeyringDocument {
  try {
    const doc = JSON.parse(Buffer.from(secret.trim(), 'base64url').toString('utf8')) as KeyringDocument;
    if (doc.v !== 1 || !Array.isArray(doc.keys) || doc.keys.length === 0) throw new Error('shape');
    return doc;
  } catch {
    throw new CryptoError('malformed_ciphertext', 'CRYPTO_DATA_KEYS is not a valid keyring secret.');
  }
}
