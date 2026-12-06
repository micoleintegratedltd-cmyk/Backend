import { ValidationError } from '../../../shared/kernel/index.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A normalised (trimmed, lower-cased) email address. */
export class Email {
  private constructor(readonly value: string) {}

  static parse(raw: string): Email {
    const value = raw.trim().toLowerCase();
    if (value.length > 254 || !EMAIL.test(value)) {
      throw new ValidationError([{ path: 'email', message: 'Enter a valid email address.' }]);
    }
    return new Email(value);
  }

  toString(): string {
    return this.value;
  }
}
