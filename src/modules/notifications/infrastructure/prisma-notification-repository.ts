import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Notification as Row, Prisma } from '../../../generated/prisma/client.js';
import type { Notification } from '../domain/notification.js';
import type { NotificationRepository } from '../domain/repositories.js';

const toNotification = (row: Row): Notification => ({ ...row, data: row.data as Record<string, unknown> });

export class PrismaNotificationRepository implements NotificationRepository {
  constructor(private readonly db: Database) {}

  async create(notification: Omit<Notification, 'id' | 'readAt'>): Promise<Notification> {
    const row = await this.db.client.notification.create({
      data: { ...notification, id: newId(), data: notification.data as Prisma.InputJsonValue },
    });
    return toNotification(row);
  }

  async find(userId: string, notificationId: string): Promise<Notification | null> {
    const row = await this.db.client.notification.findFirst({ where: { id: notificationId, userId } });
    return row ? toNotification(row) : null;
  }

  async list(userId: string, limit: number, before?: string): Promise<Notification[]> {
    const rows = await this.db.client.notification.findMany({
      where: { userId, id: before ? { lt: before } : undefined },
      orderBy: { id: 'desc' },
      take: limit,
    });
    return rows.map(toNotification);
  }

  unreadCount(userId: string): Promise<number> {
    return this.db.client.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(userId: string, notificationId: string, at: Date): Promise<boolean> {
    const { count } = await this.db.client.notification.updateMany({
      where: { id: notificationId, userId, readAt: null },
      data: { readAt: at },
    });
    return count > 0;
  }

  async markAllRead(userId: string, at: Date): Promise<number> {
    const { count } = await this.db.client.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: at },
    });
    return count;
  }

  async deleteForUser(userId: string): Promise<void> {
    await this.db.client.notification.deleteMany({ where: { userId } });
  }
}
