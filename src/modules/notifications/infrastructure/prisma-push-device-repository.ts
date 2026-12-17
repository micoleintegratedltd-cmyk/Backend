import type { BlindIndex, FieldCipher } from '../../../shared/crypto/index.js';
import { fieldContext } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { PushDevice, PushPlatform } from '../domain/push.js';
import type { PushDeviceRepository } from '../domain/repositories.js';

const TOKEN = 'push_devices.token';

export class PrismaPushDeviceRepository implements PushDeviceRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
    private readonly index: BlindIndex,
  ) {}

  private hash(token: string) {
    return this.index.compute('push-token', token);
  }

  async register(userId: string, token: string, platform: PushPlatform, at: Date): Promise<void> {
    const id = newId();
    await this.db.client.pushDevice.upsert({
      where: { tokenHash: this.hash(token) },
      create: {
        id,
        userId,
        tokenHash: this.hash(token),
        tokenCipher: this.cipher.encrypt(token, fieldContext(TOKEN, id)),
        platform,
        createdAt: at,
        lastSeenAt: at,
      },
      update: { userId, platform, lastSeenAt: at },
    });
  }

  async listForUser(userId: string, limit: number): Promise<PushDevice[]> {
    const rows = await this.db.client.pushDevice.findMany({
      where: { userId },
      orderBy: { lastSeenAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      token: this.cipher.decrypt(row.tokenCipher, fieldContext(TOKEN, row.id)),
      platform: row.platform,
      lastSeenAt: row.lastSeenAt,
    }));
  }

  async remove(userId: string, token: string): Promise<void> {
    await this.db.client.pushDevice.deleteMany({ where: { userId, tokenHash: this.hash(token) } });
  }

  async removeToken(token: string): Promise<void> {
    await this.db.client.pushDevice.deleteMany({ where: { tokenHash: this.hash(token) } });
  }

  async keepNewest(userId: string, keep: number): Promise<void> {
    const stale = await this.db.client.pushDevice.findMany({
      where: { userId },
      orderBy: { lastSeenAt: 'desc' },
      skip: keep,
      select: { id: true },
    });
    if (stale.length === 0) return;
    await this.db.client.pushDevice.deleteMany({ where: { id: { in: stale.map((device) => device.id) } } });
  }

  async deleteForUser(userId: string): Promise<void> {
    await this.db.client.pushDevice.deleteMany({ where: { userId } });
  }
}
