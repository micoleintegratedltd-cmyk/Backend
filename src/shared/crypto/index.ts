import type { AppConfig } from '../../config/index.js';
import { AuditSigner } from './audit-signer.js';
import { BlindIndex } from './blind-index.js';
import { FieldCipher } from './field-cipher.js';
import { openKeyringSecret } from './keyring-secret.js';
import { MasterKey } from './master-key.js';
import { OtpHasher } from './otp.js';
import { DEFAULT_PASSWORD_OPTIONS, PasswordHasher, type PasswordHasherOptions } from './password.js';

export { AuditSigner, type AuditSignature, AUDIT_SIGNATURE_ALGORITHM } from './audit-signer.js';
export { BlindIndex } from './blind-index.js';
export { toBytes, type Bytes, type StoredBytes } from './bytes.js';
export { canonicalJson } from './canonical-json.js';
export { CryptoError } from './errors.js';
export { FieldCipher, fieldContext } from './field-cipher.js';
export { Keyring } from './keyring.js';
export { MasterKey } from './master-key.js';
export { OtpHasher } from './otp.js';
export { PasswordHasher, type PasswordHasherOptions } from './password.js';
export { digestsEqual, generateToken, hashToken } from './tokens.js';
export { generateTotpSecret, totpCode, totpUri, verifyTotp } from './totp.js';
export { createKeyringSecret, openKeyringSecret, rotateKeyringSecret } from './keyring-secret.js';

export interface CryptoServices {
  cipher: FieldCipher;
  blindIndex: BlindIndex;
  passwords: PasswordHasher;
  otp: OtpHasher;
  signer: AuditSigner;
}

/** Unwraps the data-key ring with the X-Wing master key and assembles the crypto services. Nothing is persisted. */
export function createCryptoServices(
  config: AppConfig['crypto'],
  passwordOptions: PasswordHasherOptions = DEFAULT_PASSWORD_OPTIONS,
): CryptoServices {
  const keyring = openKeyringSecret(config.dataKeys, new MasterKey(config.masterSeed));
  return {
    cipher: new FieldCipher(keyring),
    blindIndex: new BlindIndex(config.indexKey),
    passwords: new PasswordHasher(passwordOptions),
    otp: new OtpHasher(config.otpKey),
    signer: new AuditSigner(config.signingSeed, config.signingKeyId),
  };
}
