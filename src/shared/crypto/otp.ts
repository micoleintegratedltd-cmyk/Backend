import { createHmac, randomInt } from 'node:crypto';
import type { Bytes } from './bytes.js';
import { digestsEqual } from './tokens.js';

/** Issues numeric one-time codes and stores them only as keyed HMACs bound to purpose and subject. */
export class OtpHasher {
  constructor(private readonly key: Buffer) {}

  generate(digits = 6): string {
    return randomInt(0, 10 ** digits)
      .toString()
      .padStart(digits, '0');
  }

  hash(purpose: string, subject: string, code: string): Bytes {
    return createHmac('sha256', this.key).update(`${purpose}\u0000${subject}\u0000${code}`).digest();
  }

  matches(stored: Uint8Array, purpose: string, subject: string, code: string): boolean {
    return digestsEqual(stored, this.hash(purpose, subject, code));
  }
}
