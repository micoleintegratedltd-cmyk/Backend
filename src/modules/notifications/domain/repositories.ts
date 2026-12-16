import type { Notification } from './notification.js';

export interface NotificationRepository {
  create(notification: Omit<Notification, 'id' | 'readAt'>): Promise<Notification>;
  list(userId: string, limit: number, before?: string): Promise<Notification[]>;
  unreadCount(userId: string): Promise<number>;
  markRead(userId: string, notificationId: string, at: Date): Promise<boolean>;
  markAllRead(userId: string, at: Date): Promise<number>;
  deleteForUser(userId: string): Promise<void>;
}
