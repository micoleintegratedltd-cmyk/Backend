// Thrown when encrypted data fails its integrity check or points to a key we don't have.
export class CryptoError extends Error {
  constructor(
    readonly code: 'decrypt_failed' | 'unknown_key' | 'malformed_ciphertext' | 'no_active_key',
    message: string,
  ) {
    super(message);
    this.name = 'CryptoError';
  }
}
