import { randomBytes } from 'node:crypto';

/** Prints fresh 256-bit secrets for the crypto env vars. Store them in a secret manager, never in git. */
const secret = () => randomBytes(32).toString('base64');
const keyId = `sig-${new Date().toISOString().slice(0, 7)}`;

console.log(`CRYPTO_MASTER_SEED=${secret()}`);
console.log(`CRYPTO_INDEX_KEY=${secret()}`);
console.log(`CRYPTO_OTP_KEY=${secret()}`);
console.log(`CRYPTO_SIGNING_SEED=${secret()}`);
console.log(`CRYPTO_SIGNING_KEY_ID=${keyId}`);
