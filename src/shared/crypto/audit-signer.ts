import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { toBytes, type Bytes } from './bytes.js';
import { canonicalJson } from './canonical-json.js';

export const AUDIT_SIGNATURE_ALGORITHM = 'ML-DSA-65';
const CONTEXT = new TextEncoder().encode('askmico-audit-v1');

export interface AuditSignature {
  keyId: string;
  algorithm: typeof AUDIT_SIGNATURE_ALGORITHM;
  signature: Bytes;
}

// Signs audit and legal records with ML-DSA-65 (FIPS 204). It signs a canonical JSON form so the same record
// always gives the same bytes.
export class AuditSigner {
  private readonly secretKey: Uint8Array;
  private readonly verificationKeys = new Map<string, Uint8Array>();

  constructor(
    seed: Buffer,
    readonly keyId: string,
  ) {
    if (seed.length !== 32) throw new Error('The signing seed must be 32 bytes.');
    const pair = ml_dsa65.keygen(new Uint8Array(seed));
    this.secretKey = pair.secretKey;
    this.verificationKeys.set(keyId, pair.publicKey);
  }

  // Adds the public key of a retired signing key, so records signed with it can still be checked.
  trust(keyId: string, publicKey: Uint8Array): void {
    this.verificationKeys.set(keyId, publicKey);
  }

  get publicKey(): Uint8Array {
    return this.verificationKeys.get(this.keyId)!;
  }

  sign(record: unknown): AuditSignature {
    const message = new TextEncoder().encode(canonicalJson(record));
    return {
      keyId: this.keyId,
      algorithm: AUDIT_SIGNATURE_ALGORITHM,
      signature: toBytes(ml_dsa65.sign(message, this.secretKey, { context: CONTEXT })),
    };
  }

  verify(record: unknown, signature: Uint8Array, keyId: string): boolean {
    const publicKey = this.verificationKeys.get(keyId);
    if (!publicKey) return false;
    const message = new TextEncoder().encode(canonicalJson(record));
    return ml_dsa65.verify(new Uint8Array(signature), message, publicKey, { context: CONTEXT });
  }
}
