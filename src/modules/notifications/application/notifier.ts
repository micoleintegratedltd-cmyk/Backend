import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Live } from '../../../shared/live/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { describeError, type DeliveryChannel } from '../domain/delivery.js';
import { inQuietHours, type Channel, type Draft, type Notification } from '../domain/notification.js';
import type { DeliveryFailureRepository, NotificationRepository } from '../domain/repositories.js';
import type { ChannelSender } from './channel-sender.js';
import type { PushDelivery } from './push-delivery.js';

export interface NotifierDeps {
  db: Database;
  notifications: NotificationRepository;
  failures: DeliveryFailureRepository;
  channels: ChannelSender;
  identity: IdentityApi;
  customers: CustomersApi;
  clock: Clock;
  logger: Logger;
  live: Live;
  // Null when push notifications are switched off.
  push: PushDelivery | null;
}

// Saves the in-app notification, shows it live, and sends the push, email and SMS copies the person allows.
// A copy the provider won't take is recorded for the support team to retry.
export class Notifier {
  constructor(private readonly deps: NotifierDeps) {}

  // Runs once the action that caused it has been saved, and never fails that action.
  async later(build: () => Draft[] | Promise<Draft[]>): Promise<void> {
    await this.deps.db.afterCommit(async () => {
      try {
        for (const draft of await build()) await this.deliver(draft);
      } catch (err) {
        this.deps.logger.error({ err }, 'notification failed');
      }
    });
  }

  private async deliver(draft: Draft): Promise<void> {
    const { notifications, identity, clock, live, push, channels } = this.deps;
    const notification = await notifications.create({
      userId: draft.userId,
      type: draft.type,
      title: draft.title,
      body: draft.body,
      data: draft.data,
      createdAt: clock.now(),
    });
    await live.signal('notification', [draft.userId], { notificationId: notification.id });
    const user = await identity.getUser(draft.userId);
    if (!user) return;
    const allowed = push || draft.channels.length ? await this.allowed(draft) : { push: false, channels: [] };
    if (push && allowed.push) {
      const outcome = await push.send(notification);
      if (typeof outcome === 'object') await this.recordFailure(notification, 'push', outcome.error);
    }
    for (const channel of allowed.channels) {
      try {
        await channels.send(channel, user, draft);
      } catch (err) {
        this.deps.logger.warn({ err, channel, type: draft.type }, 'notification channel failed');
        await this.recordFailure(notification, channel, describeError(err));
      }
    }
  }

  private async recordFailure(notification: Notification, channel: DeliveryChannel, error: string) {
    const { failures, clock, logger } = this.deps;
    try {
      await failures.record({
        notificationId: notification.id,
        userId: notification.userId,
        type: notification.type,
        channel,
        error,
        at: clock.now(),
      });
    } catch (err) {
      logger.error({ err, channel, type: notification.type }, 'could not record a failed notification');
    }
  }

  // Artisans get everything for now. Customers choose their channels; pushes follow their in-app setting, and
  // quiet hours hold back everything but the in-app copy.
  private async allowed(draft: Draft): Promise<{ push: boolean; channels: Channel[] }> {
    if (draft.as === 'provider') return { push: true, channels: draft.channels };
    const settings = await this.deps.customers.getContactSettings(draft.userId);
    if (inQuietHours(this.deps.clock.now(), settings.quietHours)) return { push: false, channels: [] };
    return { push: settings.inApp, channels: draft.channels.filter((channel) => settings[channel]) };
  }
}
