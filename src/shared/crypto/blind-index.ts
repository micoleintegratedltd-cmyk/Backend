import { createHmac } from 'node:crypto';
import type { Bytes } from './bytes.js';

/** Deterministic keyed fingerprint of a normalised value, used to look up and de-duplicate encrypted columns. */
export class BlindIndex {
  constructor(private readonly key: Buffer) {}

  compute(domain: string, normalisedValue: string): Bytes {
    return createHmac('sha256', this.key).update(domain).update('\u0000').update(normalisedValue).digest();
  }
}
