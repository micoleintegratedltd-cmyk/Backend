import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { renderEmail, type Mailer } from '../../../shared/mail/index.js';
import type { Live } from '../../../shared/live/index.js';
import type { SmsSender } from '../../../shared/sms/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { inQuietHours, type Channel, type Draft } from '../domain/notification.js';
import type { NotificationRepository } from '../domain/repositories.js';
import type { PushDelivery } from './push-delivery.js';

export interface NotifierDeps {
  db: Database;
  notifications: NotificationRepository;
  identity: IdentityApi;
  customers: CustomersApi;
  mailer: Mailer;
  sms: SmsSender;
  clock: Clock;
  logger: Logger;
  appUrl: string;
  live: Live;
  // Null when push notifications are switched off.
  push: PushDelivery | null;
}

// Saves the in-app notification, shows it live, and sends the push, email and SMS copies the person allows.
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
    const { notifications, identity, clock, logger, live, push } = this.deps;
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
    if (push && allowed.push) await push.send(notification);
    for (const channel of allowed.channels) {
      try {
        if (channel === 'email') {
          await this.deps.mailer.send({
            to: user.email,
            subject: draft.title,
            text: `${draft.body}\n\nOpen AskMico: ${this.deps.appUrl}`,
            html: renderEmail(draft.title, [draft.body], { label: 'Open AskMico', url: this.deps.appUrl }),
            tag: draft.type,
          });
        } else if (user.phone && user.phoneVerified) {
          await this.deps.sms.send({
            to: user.phone,
            body: `AskMico: ${draft.title}. ${draft.body}`.slice(0, 320),
            userId: draft.userId,
            kind: 'notice',
          });
        }
      } catch (err) {
        logger.warn({ err, channel, type: draft.type }, 'notification channel failed');
      }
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
