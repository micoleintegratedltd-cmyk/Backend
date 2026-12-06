import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv, toAppConfig } from '../../../src/config/index.js';
import { DataKeyStore, FieldCipher, MasterKey } from '../../../src/shared/crypto/index.js';
import { createPrismaClient, Database } from '../../../src/shared/database/index.js';

describe('DataKeyStore', () => {
  const config = toAppConfig(loadEnv());
  const db = new Database(createPrismaClient(config.databaseUrl));
  const master = new MasterKey(randomBytes(32));
  const store = new DataKeyStore(db, master);

  beforeAll(() => db.prisma.dataKey.deleteMany());
  beforeEach(() => db.prisma.dataKey.deleteMany());
  afterAll(async () => {
    await db.prisma.dataKey.deleteMany();
    await db.disconnect();
  });

  it('creates the first key on an empty table and stores it only wrapped', async () => {
    const keyring = await store.load();
    expect(keyring.activeKeyId).toBe(1);
    const row = await db.prisma.dataKey.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.algorithm).toBe('x-wing+aes-256-gcm');
    expect(row.kemCiphertext).toHaveLength(1120);
    expect(Buffer.from(row.wrappedKey).includes(keyring.get(1))).toBe(false);
  });

  it('loads the same key again after a restart', async () => {
    const first = await store.load();
    const second = await new DataKeyStore(db, master).load();
    expect(second.get(1).equals(first.get(1))).toBe(true);
  });

  it('rotates to a new active key and still decrypts old data', async () => {
    const before = new FieldCipher(await store.load());
    const blob = before.encrypt('0803 000 4567', 'identity.users.phone:u1');

    expect(await store.rotate()).toBe(2);
    const after = new FieldCipher(await store.load());
    expect(after.keyIdOf(after.encrypt('x', 'c'))).toBe(2);
    expect(after.decrypt(blob, 'identity.users.phone:u1')).toBe('0803 000 4567');
    expect(await db.prisma.dataKey.count({ where: { active: true } })).toBe(1);
  });

  it('allows only one active key at the database level', async () => {
    await store.load();
    const wrapped = master.wrap(randomBytes(32), 9);
    await expect(
      db.prisma.dataKey.create({ data: { id: 9, ...wrapped, active: true } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
