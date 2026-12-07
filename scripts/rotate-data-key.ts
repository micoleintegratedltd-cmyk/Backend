import { MasterKey, rotateKeyringSecret } from '../src/shared/crypto/index.js';

/**
 * Prints the next CRYPTO_DATA_KEYS value with a new active key appended.
 * Usage: CRYPTO_MASTER_SEED=... CRYPTO_DATA_KEYS=... npm run keys:rotate
 * Then update the secret in Cloudflare Secrets Store and redeploy; existing data keeps decrypting.
 */
const seed = process.env['CRYPTO_MASTER_SEED'];
const keyring = process.env['CRYPTO_DATA_KEYS'];
if (!seed || !keyring) {
  console.error('Set CRYPTO_MASTER_SEED and CRYPTO_DATA_KEYS in the environment of this one command.');
  process.exit(1);
}
const { secret, activeKeyId } = rotateKeyringSecret(keyring, new MasterKey(Buffer.from(seed, 'base64')));
console.error(`Data key ${activeKeyId} is now active. New CRYPTO_DATA_KEYS value:`);
console.log(secret);
