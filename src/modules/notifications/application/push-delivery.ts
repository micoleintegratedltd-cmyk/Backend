import type { Logger } from '../../../shared/http/logger.js';
import { describeError } from '../domain/delivery.js';
import type { Notification } from '../domain/notification.js';
import type { PushMessage } from '../domain/push.js';
import type { PushDeviceRepository } from '../domain/repositories.js';
import type { PushSender } from './ports.js';

// Pushes go to this many of a person's most recently used devices.
const MAX_DEVICES = 10;

// 'sent' when at least one device took it, the first error when Firebase refused every device, and
// 'no_devices' when the person has none that still work.
export type PushOutcome = 'sent' | 'no_devices' | { error: string };

// Sends a notification to the person's phones and browsers, for when the app is closed. Devices Firebase
// says are gone are forgotten.
export class PushDelivery {
  constructor(
    private readonly devices: PushDeviceRepository,
    private readonly sender: PushSender,
    private readonly logger: Logger,
  ) {}

  async send(notification: Notification): Promise<PushOutcome> {
    const devices = await this.devices.listForUser(notification.userId, MAX_DEVICES);
    const message = toPushMessage(notification);
    const results = await Promise.all(
      devices.map(async (device) => {
        try {
          if ((await this.sender.send(device.token, message)) === 'invalid_token') {
            await this.devices.removeToken(device.token);
            return 'gone';
          }
          return 'sent';
        } catch (err) {
          this.logger.warn({ err, type: notification.type }, 'push failed');
          return describeError(err);
        }
      }),
    );
    if (results.includes('sent')) return 'sent';
    const error = results.find((result) => result !== 'gone');
    return error ? { error } : 'no_devices';
  }
}

function toPushMessage(notification: Notification): PushMessage {
  const data: Record<string, string> = { type: notification.type, notificationId: notification.id };
  for (const [key, value] of Object.entries(notification.data)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      data[key] = String(value);
    }
  }
  return {
    title: notification.title,
    body: notification.body,
    data,
    group: data['conversationId'] ?? data['jobId'] ?? notification.type,
  };
}
