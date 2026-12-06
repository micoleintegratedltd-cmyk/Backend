import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoError, MasterKey } from '../../../src/shared/crypto/index.js';

describe('MasterKey (X-Wing: ML-KEM-768 + X25519)', () => {
  const seed = randomBytes(32);

  it('wraps and unwraps a data key', () => {
    const master = new MasterKey(seed);
    const dataKey = randomBytes(32);
    const wrapped = master.wrap(dataKey, 1);
    expect(wrapped.kemCiphertext).toHaveLength(1120);
    expect(master.unwrap(wrapped, 1).equals(dataKey)).toBe(true);
  });

  it('is deterministic from the seed across restarts', () => {
    const dataKey = randomBytes(32);
    const wrapped = new MasterKey(seed).wrap(dataKey, 3);
    expect(new MasterKey(Buffer.from(seed)).unwrap(wrapped, 3).equals(dataKey)).toBe(true);
  });

  it('refuses to unwrap with another master key', () => {
    const wrapped = new MasterKey(seed).wrap(randomBytes(32), 1);
    expect(() => new MasterKey(randomBytes(32)).unwrap(wrapped, 1)).toThrow(CryptoError);
  });

  it('binds the wrapped key to its key id', () => {
    const master = new MasterKey(seed);
    const wrapped = master.wrap(randomBytes(32), 1);
    expect(() => master.unwrap(wrapped, 2)).toThrow(CryptoError);
  });

  it('rejects a tampered KEM ciphertext', () => {
    const master = new MasterKey(seed);
    const wrapped = master.wrap(randomBytes(32), 1);
    wrapped.kemCiphertext[10]! ^= 0xff;
    expect(() => master.unwrap(wrapped, 1)).toThrow(CryptoError);
  });
});
