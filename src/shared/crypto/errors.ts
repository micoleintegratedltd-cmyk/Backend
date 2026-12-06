/** Raised when ciphertext cannot be authenticated or references an unknown key. */
export class CryptoError extends Error {
  constructor(
    readonly code: 'decrypt_failed' | 'unknown_key' | 'malformed_ciphertext' | 'no_active_key',
    message: string,
  ) {
    super(message);
    this.name = 'CryptoError';
  }
}
