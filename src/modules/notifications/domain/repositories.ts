import type { DeliveryChannel, DeliveryFailure, FailureGroup } from './delivery.js';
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

export interface DeliveryFailureRepository {
  record(failure: {
    notificationId: string;
    userId: string;
    type: string;
    channel: DeliveryChannel;
    error: string;
    at: Date;
  }): Promise<void>;
  // Failures still waiting, the group with the newest failure first.
  groups(): Promise<FailureGroup[]>;
  // The oldest failures still waiting in one group.
  waiting(type: string, channel: DeliveryChannel, limit: number): Promise<DeliveryFailure[]>;
  // Counts a new attempt, only if nobody else has since: false means another retry already has it.
  claim(failure: DeliveryFailure, at: Date): Promise<boolean>;
  markSent(id: string, at: Date): Promise<void>;
  markFailed(id: string, error: string, at: Date): Promise<void>;
  dismissOne(id: string, at: Date): Promise<void>;
  // Dismisses every failure still waiting in the group and says how many.
  dismiss(type: string, channel: DeliveryChannel, at: Date): Promise<number>;
  countWaiting(type: string, channel: DeliveryChannel): Promise<number>;
  deleteForUser(userId: string): Promise<void>;
}
