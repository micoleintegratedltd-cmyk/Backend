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

// The fingerprint of an ID number, the same wherever AskMico sees it, so two accounts that give the same ID
// can be found without keeping the number.
export const idNumberKey = (index: BlindIndex, idType: string, idNumber: string): Bytes =>
  index.compute('identity.id_number', `${idType}:${idNumber.trim().toUpperCase()}`);
