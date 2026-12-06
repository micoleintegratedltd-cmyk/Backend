import { open, seal } from './aes-gcm.js';
import type { Bytes } from './bytes.js';
import { CryptoError } from './errors.js';
import type { Keyring } from './keyring.js';

const FORMAT_VERSION = 1;
const HEADER_LENGTH = 3;

/**
 * Encrypts individual column values with AES-256-GCM.
 * Layout: version(1) ‖ keyId(2, big-endian) ‖ nonce(12) ‖ ciphertext ‖ tag(16).
 * The context (e.g. "identity.users.email:<rowId>") is bound as AAD, so a value moved to another row or column fails.
 */
export class FieldCipher {
  constructor(private readonly keyring: Keyring) {}

  encrypt(plaintext: string, context: string): Bytes {
    const { id, key } = this.keyring.active();
    const header = Buffer.alloc(HEADER_LENGTH);
    header.writeUInt8(FORMAT_VERSION, 0);
    header.writeUInt16BE(id, 1);
    const sealed = seal(key, Buffer.from(plaintext, 'utf8'), this.aad(header, context));
    return Buffer.concat([header, sealed]);
  }

  decrypt(blob: Uint8Array, context: string): string {
    const data = Buffer.from(blob);
    if (data.length < HEADER_LENGTH || data.readUInt8(0) !== FORMAT_VERSION) {
      throw new CryptoError('malformed_ciphertext', 'Unsupported ciphertext format.');
    }
    const header = data.subarray(0, HEADER_LENGTH);
    const key = this.keyring.get(data.readUInt16BE(1));
    return open(key, data.subarray(HEADER_LENGTH), this.aad(header, context)).toString('utf8');
  }

  encryptNullable(plaintext: string | null | undefined, context: string): Bytes | null {
    return plaintext == null ? null : this.encrypt(plaintext, context);
  }

  decryptNullable(blob: Uint8Array | null | undefined, context: string): string | null {
    return blob == null ? null : this.decrypt(blob, context);
  }

  /** Id of the key a ciphertext was written with, used to find rows needing re-encryption. */
  keyIdOf(blob: Uint8Array): number {
    return Buffer.from(blob).readUInt16BE(1);
  }

  private aad(header: Buffer, context: string): Buffer {
    return Buffer.concat([header, Buffer.from(context, 'utf8')]);
  }
}

/** Builds the AAD context string for a column value of a given row. */
export const fieldContext = (column: string, rowId: string): string => `${column}:${rowId}`;
