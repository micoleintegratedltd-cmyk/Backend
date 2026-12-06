import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AuditSigner,
  BlindIndex,
  OtpHasher,
  PasswordHasher,
  canonicalJson,
  generateToken,
  generateTotpSecret,
  hashToken,
  totpCode,
  verifyTotp,
} from '../../../src/shared/crypto/index.js';

describe('BlindIndex', () => {
  const index = new BlindIndex(randomBytes(32));

  it('is deterministic per domain and value', () => {
    expect(index.compute('email', 'a@b.com').equals(index.compute('email', 'a@b.com'))).toBe(true);
  });

  it('separates domains', () => {
    expect(index.compute('email', 'x').equals(index.compute('phone', 'x'))).toBe(false);
  });
});

describe('PasswordHasher (argon2id)', () => {
  const hasher = new PasswordHasher({ memoryCost: 8192, timeCost: 2, parallelism: 1 });

  it('verifies the right password and rejects the wrong one', async () => {
    const hash = await hasher.hash('Str0ngPass!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await hasher.verify(hash, 'Str0ngPass!')).toBe(true);
    expect(await hasher.verify(hash, 'str0ngpass!')).toBe(false);
  });

  it('flags hashes made with weaker parameters for rehash', async () => {
    const weak = await new PasswordHasher({ memoryCost: 4096, timeCost: 1, parallelism: 1 }).hash('x');
    expect(hasher.needsRehash(weak)).toBe(true);
  });

  it('returns false for a malformed hash instead of throwing', async () => {
    expect(await hasher.verify('not-a-hash', 'x')).toBe(false);
  });
});

describe('opaque tokens', () => {
  it('carry a prefix and 256 bits of entropy, hashed with SHA-256', () => {
    const token = generateToken('amk_rt');
    expect(token).toMatch(/^amk_rt_[A-Za-z0-9_-]{43}$/);
    expect(hashToken(token)).toHaveLength(32);
    expect(hashToken(token).equals(hashToken(token))).toBe(true);
  });
});

describe('OtpHasher', () => {
  const otp = new OtpHasher(randomBytes(32));

  it('generates zero-padded 6-digit codes', () => {
    for (let i = 0; i < 50; i++) expect(otp.generate()).toMatch(/^\d{6}$/);
  });

  it('binds codes to purpose and subject', () => {
    const stored = otp.hash('email_verification', 'user-1', '123456');
    expect(otp.matches(stored, 'email_verification', 'user-1', '123456')).toBe(true);
    expect(otp.matches(stored, 'password_reset', 'user-1', '123456')).toBe(false);
    expect(otp.matches(stored, 'email_verification', 'user-2', '123456')).toBe(false);
  });
});

describe('AuditSigner (ML-DSA-65)', () => {
  const signer = new AuditSigner(randomBytes(32), 'sig-test');
  const record = {
    userId: 'u1',
    documents: ['terms@v3', 'privacy@v2'],
    acceptedAt: new Date('2026-12-06T10:00:00Z'),
  };

  it('signs and verifies, independent of key order', () => {
    const { signature, keyId, algorithm } = signer.sign(record);
    expect(algorithm).toBe('ML-DSA-65');
    expect(signature).toHaveLength(3309);
    const reordered = { acceptedAt: record.acceptedAt, documents: record.documents, userId: 'u1' };
    expect(signer.verify(reordered, signature, keyId)).toBe(true);
  });

  it('detects a modified record', () => {
    const { signature, keyId } = signer.sign(record);
    expect(signer.verify({ ...record, userId: 'u2' }, signature, keyId)).toBe(false);
  });

  it('verifies records signed by a retired key once it is trusted', () => {
    const retired = new AuditSigner(randomBytes(32), 'sig-old');
    const { signature } = retired.sign(record);
    expect(signer.verify(record, signature, 'sig-old')).toBe(false);
    signer.trust('sig-old', retired.publicKey);
    expect(signer.verify(record, signature, 'sig-old')).toBe(true);
  });

  it('produces canonical JSON with sorted keys', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
});

describe('TOTP (RFC 6238)', () => {
  const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  it('matches the RFC 6238 SHA-1 test vectors', () => {
    expect(totpCode(rfcSecret, new Date(59_000), { digits: 8 })).toBe('94287082');
    expect(totpCode(rfcSecret, new Date(1_111_111_109_000), { digits: 8 })).toBe('07081804');
    expect(totpCode(rfcSecret, new Date(2_000_000_000_000), { digits: 8 })).toBe('69279037');
  });

  it('accepts the adjacent step and rejects older ones', () => {
    const secret = generateTotpSecret();
    const now = new Date('2026-12-06T10:00:00Z');
    const previous = totpCode(secret, new Date(now.getTime() - 30_000));
    expect(verifyTotp(secret, previous, now)).not.toBeNull();
    expect(verifyTotp(secret, totpCode(secret, new Date(now.getTime() - 120_000)), now)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull();
  });
});
