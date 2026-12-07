import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CryptoError,
  FieldCipher,
  MasterKey,
  createKeyringSecret,
  openKeyringSecret,
  rotateKeyringSecret,
} from '../../../src/shared/crypto/index.js';

describe('keyring secret (data keys wrapped with X-Wing)', () => {
  const master = new MasterKey(randomBytes(32));

  it('opens a fresh secret with key 1 active', () => {
    const keyring = openKeyringSecret(createKeyringSecret(master), master);
    expect(keyring.activeKeyId).toBe(1);
    expect(keyring.size).toBe(1);
  });

  it('never contains the raw data key', () => {
    const secret = createKeyringSecret(master);
    const rawKey = openKeyringSecret(secret, master).get(1);
    expect(Buffer.from(secret, 'base64url').includes(rawKey)).toBe(false);
  });

  it('is useless without the master seed', () => {
    const secret = createKeyringSecret(master);
    expect(() => openKeyringSecret(secret, new MasterKey(randomBytes(32)))).toThrow(CryptoError);
  });

  it('rotates to a new active key and keeps old ciphertext readable', () => {
    const first = createKeyringSecret(master);
    const before = new FieldCipher(openKeyringSecret(first, master));
    const blob = before.encrypt('0803 000 4567', 'identity.users.phone:u1');

    const { secret, activeKeyId } = rotateKeyringSecret(first, master);
    expect(activeKeyId).toBe(2);
    const after = new FieldCipher(openKeyringSecret(secret, master));
    expect(after.keyIdOf(after.encrypt('x', 'c'))).toBe(2);
    expect(after.decrypt(blob, 'identity.users.phone:u1')).toBe('0803 000 4567');
  });

  it('refuses to rotate with the wrong master seed', () => {
    const secret = createKeyringSecret(master);
    expect(() => rotateKeyringSecret(secret, new MasterKey(randomBytes(32)))).toThrow(CryptoError);
  });

  it('rejects a malformed secret', () => {
    expect(() => openKeyringSecret('not-a-keyring', master)).toThrow(/not a valid keyring secret/);
  });

  it('detects a swapped key id', () => {
    const doc = JSON.parse(Buffer.from(createKeyringSecret(master), 'base64url').toString());
    doc.keys[0].id = 7;
    doc.active = 7;
    const tampered = Buffer.from(JSON.stringify(doc)).toString('base64url');
    expect(() => openKeyringSecret(tampered, master)).toThrow(CryptoError);
  });
});
