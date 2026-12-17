import type { Notification } from './notification.js';
import type { PushDevice, PushPlatform } from './push.js';

export interface NotificationRepository {
  create(notification: Omit<Notification, 'id' | 'readAt'>): Promise<Notification>;
  find(userId: string, notificationId: string): Promise<Notification | null>;
  list(userId: string, limit: number, before?: string): Promise<Notification[]>;
  unreadCount(userId: string): Promise<number>;
  markRead(userId: string, notificationId: string, at: Date): Promise<boolean>;
  markAllRead(userId: string, at: Date): Promise<number>;
  deleteForUser(userId: string): Promise<void>;
}

export interface PushDeviceRepository {
  // Saves the device for this user. A token already saved for someone else moves to this user, since the
  // phone has changed hands or accounts.
  register(userId: string, token: string, platform: PushPlatform, at: Date): Promise<void>;
  // The user's devices, most recently seen first.
  listForUser(userId: string, limit: number): Promise<PushDevice[]>;
  // Removes the token only if it belongs to this user.
  remove(userId: string, token: string): Promise<void>;
  // Removes a token Firebase says no longer works.
  removeToken(token: string): Promise<void>;
  // Keeps the user's most recently seen devices and drops the rest.
  keepNewest(userId: string, keep: number): Promise<void>;
  deleteForUser(userId: string): Promise<void>;
}
