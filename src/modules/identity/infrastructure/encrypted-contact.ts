import type { BlindIndex, Bytes, FieldCipher } from '../../../shared/crypto/index.js';
import { fieldContext } from '../../../shared/crypto/index.js';
import type { Email } from '../domain/email.js';
import type { PhoneNumber } from '../domain/phone-number.js';

// Encrypts the email and phone columns and builds the lookup hashes for them.
export class ContactCrypto {
  constructor(
    private readonly cipher: FieldCipher,
    private readonly index: BlindIndex,
  ) {}

  emailIndex(email: Email): Bytes {
    return this.index.compute('email', email.value);
  }

  phoneIndex(phone: PhoneNumber): Bytes {
    return this.index.compute('phone', phone.value);
  }

  deviceHash(deviceId: string): Bytes {
    return this.index.compute('device', deviceId);
  }

  encrypt(column: string, rowId: string, value: string): Bytes {
    return this.cipher.encrypt(value, fieldContext(column, rowId));
  }

  decrypt(column: string, rowId: string, blob: Uint8Array): string {
    return this.cipher.decrypt(blob, fieldContext(column, rowId));
  }
}
