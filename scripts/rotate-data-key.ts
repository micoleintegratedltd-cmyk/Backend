import { loadEnv, toAppConfig } from '../src/config/index.js';
import { DataKeyStore, MasterKey } from '../src/shared/crypto/index.js';
import { createPrismaClient, Database } from '../src/shared/database/index.js';

/** Adds a new active data encryption key. Existing ciphertext keeps decrypting with its original key. */
const config = toAppConfig(loadEnv());
const db = new Database(createPrismaClient(config.databaseUrl));
const store = new DataKeyStore(db, new MasterKey(config.crypto.masterSeed));
const id = await store.rotate();
console.log(`Data key ${id} is now active. Restart the API so every instance loads it.`);
await db.disconnect();
