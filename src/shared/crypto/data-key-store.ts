import { randomBytes } from 'node:crypto';
import type { Database } from '../database/database.js';
import { Keyring } from './keyring.js';
import { KEY_WRAP_ALGORITHM, type MasterKey } from './master-key.js';

/** Persists wrapped data keys in platform.data_keys and loads them into a Keyring at boot. */
export class DataKeyStore {
  constructor(
    private readonly db: Database,
    private readonly masterKey: MasterKey,
  ) {}

  /** Unwraps every stored key; creates the first key when the table is empty. */
  async load(): Promise<Keyring> {
    let rows = await this.db.prisma.dataKey.findMany({ orderBy: { id: 'asc' } });
    if (rows.length === 0) {
      await this.createKey(1);
      rows = await this.db.prisma.dataKey.findMany({ orderBy: { id: 'asc' } });
    }
    const keyring = new Keyring();
    for (const row of rows) {
      const key = this.masterKey.unwrap(row, row.id);
      keyring.add(row.id, key, row.active);
    }
    return keyring;
  }

  /** Adds a new active data key; older keys stay available for decryption. Returns the new key id. */
  async rotate(): Promise<number> {
    return this.db.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE platform.data_keys IN EXCLUSIVE MODE`;
      const latest = await tx.dataKey.aggregate({ _max: { id: true } });
      const id = (latest._max.id ?? 0) + 1;
      await tx.dataKey.updateMany({
        where: { active: true },
        data: { active: false, retiredAt: new Date() },
      });
      await tx.dataKey.create({
        data: {
          id,
          ...this.masterKey.wrap(randomBytes(32), id),
          algorithm: KEY_WRAP_ALGORITHM,
          active: true,
        },
      });
      return id;
    });
  }

  private async createKey(id: number): Promise<void> {
    await this.db.prisma.dataKey.createMany({
      data: [
        { id, ...this.masterKey.wrap(randomBytes(32), id), algorithm: KEY_WRAP_ALGORITHM, active: true },
      ],
      skipDuplicates: true,
    });
  }
}
