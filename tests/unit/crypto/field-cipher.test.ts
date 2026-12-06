import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoError, FieldCipher, Keyring, fieldContext } from '../../../src/shared/crypto/index.js';

const keyringWith = (...ids: number[]) => {
  const keyring = new Keyring();
  ids.forEach((id, index) => keyring.add(id, randomBytes(32), index === ids.length - 1));
  return keyring;
};

describe('FieldCipher (AES-256-GCM)', () => {
  const context = fieldContext('identity.users.email', 'row-1');

  it('round-trips unicode text', () => {
    const cipher = new FieldCipher(keyringWith(1));
    const blob = cipher.encrypt('amaka.eze@gmail.com · ₦45,000', context);
    expect(cipher.decrypt(blob, context)).toBe('amaka.eze@gmail.com · ₦45,000');
  });

  it('uses a fresh nonce so equal plaintexts give different ciphertexts', () => {
    const cipher = new FieldCipher(keyringWith(1));
    expect(cipher.encrypt('same', context).equals(cipher.encrypt('same', context))).toBe(false);
  });

  it('rejects a single flipped bit', () => {
    const cipher = new FieldCipher(keyringWith(1));
    const blob = cipher.encrypt('secret', context);
    blob[blob.length - 20]! ^= 0x01;
    expect(() => cipher.decrypt(blob, context)).toThrow(CryptoError);
  });

  it('rejects a ciphertext moved to another row', () => {
    const cipher = new FieldCipher(keyringWith(1));
    const blob = cipher.encrypt('secret', context);
    expect(() => cipher.decrypt(blob, fieldContext('identity.users.email', 'row-2'))).toThrow(
      /authentication/,
    );
  });

  it('rejects a tampered key id in the header', () => {
    const keyring = keyringWith(1, 2);
    const cipher = new FieldCipher(keyring);
    const blob = cipher.encrypt('secret', context);
    blob.writeUInt16BE(1, 1);
    expect(() => cipher.decrypt(blob, context)).toThrow(CryptoError);
  });

  it('keeps decrypting values written under a retired key after rotation', () => {
    const keyring = new Keyring();
    const oldKey = randomBytes(32);
    keyring.add(1, oldKey, true);
    const old = new FieldCipher(keyring).encrypt('legacy', context);

    keyring.add(2, randomBytes(32), true);
    const cipher = new FieldCipher(keyring);
    const fresh = cipher.encrypt('fresh', context);

    expect(cipher.keyIdOf(old)).toBe(1);
    expect(cipher.keyIdOf(fresh)).toBe(2);
    expect(cipher.decrypt(old, context)).toBe('legacy');
    expect(cipher.decrypt(fresh, context)).toBe('fresh');
  });

  it('fails clearly for an unknown key id', () => {
    const blob = new FieldCipher(keyringWith(7)).encrypt('x', context);
    expect(() => new FieldCipher(keyringWith(1)).decrypt(blob, context)).toThrow(/No data key with id 7/);
  });
});
