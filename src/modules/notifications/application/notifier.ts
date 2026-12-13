import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { renderEmail, type Mailer } from '../../../shared/mail/index.js';
import type { SmsSender } from '../../../shared/sms/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { inQuietHours, type Channel, type Draft } from '../domain/notification.js';
import type { NotificationRepository } from '../domain/repositories.js';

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
}

// Saves the in-app notification and sends the email and SMS copies the person allows.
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
    const { notifications, identity, clock, logger } = this.deps;
    await notifications.create({
      userId: draft.userId,
      type: draft.type,
      title: draft.title,
      body: draft.body,
      data: draft.data,
      createdAt: clock.now(),
    });
    const user = await identity.getUser(draft.userId);
    if (!user) return;
    for (const channel of await this.allowed(draft)) {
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
          });
        }
      } catch (err) {
        logger.warn({ err, channel, type: draft.type }, 'notification channel failed');
      }
    }
  }

  private async allowed(draft: Draft): Promise<Channel[]> {
    if (draft.channels.length === 0 || draft.as === 'provider') return draft.channels;
    const settings = await this.deps.customers.getContactSettings(draft.userId);
    if (inQuietHours(this.deps.clock.now(), settings.quietHours)) return [];
    return draft.channels.filter((channel) => settings[channel]);
  }
}
