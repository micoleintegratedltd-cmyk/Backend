import { randomBytes } from 'node:crypto';
import { createKeyringSecret, MasterKey } from '../src/shared/crypto/index.js';

// Prints a new set of crypto secrets. In production, paste each value straight into Cloudflare Secrets Store
// and never save it to a file. Saving the output is only for a local .env in development.
const secret = () => randomBytes(32).toString('base64');
const masterSeed = randomBytes(32);

console.log(`CRYPTO_MASTER_SEED=${masterSeed.toString('base64')}`);
console.log(`CRYPTO_DATA_KEYS=${createKeyringSecret(new MasterKey(masterSeed))}`);
console.log(`CRYPTO_INDEX_KEY=${secret()}`);
console.log(`CRYPTO_OTP_KEY=${secret()}`);
console.log(`CRYPTO_SIGNING_SEED=${secret()}`);
console.log(`CRYPTO_SIGNING_KEY_ID=sig-${new Date().toISOString().slice(0, 7)}`);
