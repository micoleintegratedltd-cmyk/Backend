import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { DeliveryFailure as Row } from '../../../generated/prisma/client.js';
import type { DeliveryChannel, DeliveryFailure, FailureGroup } from '../domain/delivery.js';
import type { DeliveryFailureRepository } from '../domain/repositories.js';

const toFailure = (row: Row): DeliveryFailure => ({ ...row, channel: row.channel as DeliveryChannel });

export class PrismaDeliveryFailureRepository implements DeliveryFailureRepository {
  constructor(private readonly db: Database) {}

  async record(failure: {
    notificationId: string;
    userId: string;
    type: string;
    channel: DeliveryChannel;
    error: string;
    at: Date;
  }): Promise<void> {
    const { at, ...rest } = failure;
    await this.db.client.deliveryFailure.create({
      data: { ...rest, id: newId(), createdAt: at, updatedAt: at },
    });
  }

  async groups(): Promise<FailureGroup[]> {
    const rows = await this.db.client.deliveryFailure.groupBy({
      by: ['type', 'channel'],
      where: { status: 'failed' },
      _count: { _all: true },
      _min: { createdAt: true },
      _max: { createdAt: true },
    });
    const groups = await Promise.all(
      rows.map(async (row) => {
        const newest = await this.db.client.deliveryFailure.findFirst({
          where: { status: 'failed', type: row.type, channel: row.channel },
          orderBy: { createdAt: 'desc' },
          select: { error: true },
        });
        return {
          type: row.type,
          channel: row.channel as DeliveryChannel,
          count: row._count._all,
          firstAt: row._min.createdAt!,
          lastAt: row._max.createdAt!,
          lastError: newest?.error ?? '',
        };
      }),
    );
    return groups.sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
  }

  async waiting(type: string, channel: DeliveryChannel, limit: number): Promise<DeliveryFailure[]> {
    const rows = await this.db.client.deliveryFailure.findMany({
      where: { status: 'failed', type, channel },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return rows.map(toFailure);
  }

  async claim(failure: DeliveryFailure, at: Date): Promise<boolean> {
    const { count } = await this.db.client.deliveryFailure.updateMany({
      where: { id: failure.id, status: 'failed', attempts: failure.attempts },
      data: { attempts: failure.attempts + 1, updatedAt: at },
    });
    return count === 1;
  }

  async markSent(id: string, at: Date): Promise<void> {
    await this.db.client.deliveryFailure.update({ where: { id }, data: { status: 'sent', updatedAt: at } });
  }

  async markFailed(id: string, error: string, at: Date): Promise<void> {
    await this.db.client.deliveryFailure.update({ where: { id }, data: { error, updatedAt: at } });
  }

  async dismissOne(id: string, at: Date): Promise<void> {
    await this.db.client.deliveryFailure.update({
      where: { id },
      data: { status: 'dismissed', updatedAt: at },
    });
  }

  async dismiss(type: string, channel: DeliveryChannel, at: Date): Promise<number> {
    const { count } = await this.db.client.deliveryFailure.updateMany({
      where: { status: 'failed', type, channel },
      data: { status: 'dismissed', updatedAt: at },
    });
    return count;
  }

  countWaiting(type: string, channel: DeliveryChannel): Promise<number> {
    return this.db.client.deliveryFailure.count({ where: { status: 'failed', type, channel } });
  }

  async deleteForUser(userId: string): Promise<void> {
    await this.db.client.deliveryFailure.deleteMany({ where: { userId } });
  }
}
