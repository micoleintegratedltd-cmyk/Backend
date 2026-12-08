import { createHmac } from 'node:crypto';
import type { Bytes } from './bytes.js';

// Makes a keyed fingerprint of a value. The same input always gives the same fingerprint, so we can look up
// encrypted columns and spot duplicates without decrypting.
export class BlindIndex {
  constructor(private readonly key: Buffer) {}

  compute(domain: string, normalisedValue: string): Bytes {
    return createHmac('sha256', this.key).update(domain).update('\u0000').update(normalisedValue).digest();
  }
}
