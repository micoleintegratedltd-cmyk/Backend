import type { Channel } from './notification.js';

export type DeliveryChannel = Channel | 'push';

export const DELIVERY_CHANNELS = ['email', 'sms', 'push'] as const satisfies readonly DeliveryChannel[];

// A copy of a notification that could not be sent. `attempts` counts the first try and every retry.
export interface DeliveryFailure {
  id: string;
  notificationId: string;
  userId: string;
  type: string;
  channel: DeliveryChannel;
  status: 'failed' | 'sent' | 'dismissed';
  error: string;
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
}

// Failures still waiting, grouped by notice and channel, with the newest error as a sample.
export interface FailureGroup {
  type: string;
  channel: DeliveryChannel;
  count: number;
  firstAt: Date;
  lastAt: Date;
  lastError: string;
}

// Keeps the error short and leaves out email addresses and phone numbers a provider may repeat back.
export function describeError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
    .slice(0, 300);
}
