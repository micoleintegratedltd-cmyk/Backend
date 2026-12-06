import { ValidationError } from '../../../shared/kernel/index.js';

/** A phone number normalised to E.164. Nigerian local formats (0803…, 234803…) are converted to +234. */
export class PhoneNumber {
  private constructor(readonly value: string) {}

  static parse(raw: string): PhoneNumber {
    const digits = raw.replace(/[\s()-]/g, '');
    let value: string | null = null;
    if (/^0[789][01]\d{8}$/.test(digits)) value = `+234${digits.slice(1)}`;
    else if (/^234[789][01]\d{8}$/.test(digits)) value = `+${digits}`;
    else if (/^\+234[789][01]\d{8}$/.test(digits)) value = digits;
    else if (/^\+[1-9]\d{7,14}$/.test(digits) && !digits.startsWith('+234')) value = digits;
    if (!value) throw new ValidationError([{ path: 'phone', message: 'Enter a valid phone number.' }]);
    return new PhoneNumber(value);
  }

  toString(): string {
    return this.value;
  }
}
