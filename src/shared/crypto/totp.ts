import { createHmac, randomBytes } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export interface TotpOptions {
  digits: number;
  periodSeconds: number;
  window: number;
}

const DEFAULTS: TotpOptions = { digits: 6, periodSeconds: 30, window: 1 };

// Creates a random 160-bit secret for an authenticator app, encoded in base32.
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

// Builds the otpauth:// link that authenticator apps scan as a QR code.
export function totpUri(secret: string, account: string, issuer = 'AskMico'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// The RFC 6238 code for a given time.
export function totpCode(secret: string, at: Date, options: Partial<TotpOptions> = {}): string {
  const { digits, periodSeconds } = { ...DEFAULTS, ...options };
  return hotp(base32Decode(secret), Math.floor(at.getTime() / 1000 / periodSeconds), digits);
}

// Checks a code against the current time step and `window` steps either side. Returns the step that matched.
export function verifyTotp(
  secret: string,
  code: string,
  at: Date,
  options: Partial<TotpOptions> = {},
): number | null {
  const { digits, periodSeconds, window } = { ...DEFAULTS, ...options };
  if (!/^\d+$/.test(code) || code.length !== digits) return null;
  const key = base32Decode(secret);
  const step = Math.floor(at.getTime() / 1000 / periodSeconds);
  for (let offset = -window; offset <= window; offset++) {
    if (hotp(key, step + offset, digits) === code) return step + offset;
  }
  return null;
}

function hotp(key: Buffer, counter: number, digits: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', key).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

function base32Encode(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input: string): Buffer {
  const clean = input.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error('Invalid base32 secret.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}
