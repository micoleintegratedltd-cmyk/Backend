import { ValidationError } from '../../../shared/kernel/index.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// An email address, trimmed and lower-cased so the same address always looks the same.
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
