import { hkdfSync } from 'node:crypto';
import { ml_kem768_x25519 as xwing } from '@noble/post-quantum/hybrid.js';
import { open, seal } from './aes-gcm.js';
import { toBytes, type Bytes } from './bytes.js';

export const KEY_WRAP_ALGORITHM = 'x-wing+aes-256-gcm';
const HKDF_INFO = Buffer.from('askmico/data-key-wrap/v1');

export interface WrappedKey {
  kemCiphertext: Bytes;
  wrappedKey: Bytes;
}

// The post-quantum master key: a hybrid X-Wing key pair (ML-KEM-768 + X25519) built from a 32-byte seed. Each
// data key is wrapped with its own fresh shared secret, so an attacker would have to break both the lattice
// part and the curve part.
export class MasterKey {
  private readonly publicKey: Uint8Array;
  private readonly secretKey: Uint8Array;

  constructor(seed: Buffer) {
    if (seed.length !== 32) throw new Error('The master seed must be 32 bytes.');
    const pair = xwing.keygen(new Uint8Array(seed));
    this.publicKey = pair.publicKey;
    this.secretKey = pair.secretKey;
  }

  wrap(dataKey: Buffer, keyId: number): WrappedKey {
    const { cipherText, sharedSecret } = xwing.encapsulate(this.publicKey);
    const kek = this.deriveKek(sharedSecret, cipherText);
    return {
      kemCiphertext: toBytes(cipherText),
      wrappedKey: seal(kek, dataKey, this.aad(keyId)),
    };
  }

  unwrap(wrapped: { kemCiphertext: Uint8Array; wrappedKey: Uint8Array }, keyId: number): Bytes {
    const sharedSecret = xwing.decapsulate(new Uint8Array(wrapped.kemCiphertext), this.secretKey);
    const kek = this.deriveKek(sharedSecret, wrapped.kemCiphertext);
    return open(kek, wrapped.wrappedKey, this.aad(keyId));
  }

  private deriveKek(sharedSecret: Uint8Array, kemCiphertext: Uint8Array): Buffer {
    return Buffer.from(hkdfSync('sha256', sharedSecret, kemCiphertext, HKDF_INFO, 32));
  }

  private aad(keyId: number): Buffer {
    return Buffer.from(`data-key:${keyId}`);
  }
}
