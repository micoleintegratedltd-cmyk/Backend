import type { Clock } from '../../../shared/kernel/index.js';
import type { IdentityApi, UserSummary } from '../../identity/index.js';
import { describeError, type DeliveryFailure, type FailureGroup } from '../domain/delivery.js';
import type { Notification } from '../domain/notification.js';
import type { DeliveryFailureRepository, NotificationRepository } from '../domain/repositories.js';
import type { ChannelSender } from './channel-sender.js';
import type { PushDelivery } from './push-delivery.js';

// One retry goes through at most this many failures, this many at a time.
const RETRY_BATCH = 100;
const AT_ONCE = 10;

type Outcome = 'sent' | 'failed' | 'skipped';

export interface RetryResult {
  sent: number;
  failed: number;
  // Copies that can't go to the person any more, like an SMS after they removed their phone. They are
  // dismissed.
  skipped: number;
  // Failures still waiting in the group afterwards.
  waiting: number;
}

// The support team's list of email, SMS and push copies that could not be sent, grouped by notice and
// channel, with retry and dismiss for a whole group. A retry sends the in-app text again; the longer email
// text of a support reply is not kept.
export class FailedDeliveries {
  constructor(
    private readonly deps: {
      failures: DeliveryFailureRepository;
      notifications: NotificationRepository;
      identity: Pick<IdentityApi, 'getUser'>;
      channels: ChannelSender;
      // Null when push notifications are switched off.
      push: PushDelivery | null;
      clock: Clock;
    },
  ) {}

  groups(): Promise<FailureGroup[]> {
    return this.deps.failures.groups();
  }

  async retry(type: string, channel: DeliveryFailure['channel']): Promise<RetryResult> {
    const { failures } = this.deps;
    const list = await failures.waiting(type, channel, RETRY_BATCH);
    const result = { sent: 0, failed: 0, skipped: 0 };
    for (let start = 0; start < list.length; start += AT_ONCE) {
      const outcomes = await Promise.all(list.slice(start, start + AT_ONCE).map((one) => this.retryOne(one)));
      for (const outcome of outcomes) if (outcome) result[outcome] += 1;
    }
    return { ...result, waiting: await failures.countWaiting(type, channel) };
  }

  async dismiss(type: string, channel: DeliveryFailure['channel']): Promise<number> {
    return this.deps.failures.dismiss(type, channel, this.deps.clock.now());
  }

  // Null when another retry got to this failure first.
  private async retryOne(failure: DeliveryFailure): Promise<Outcome | null> {
    const { failures, notifications, identity, clock } = this.deps;
    if (!(await failures.claim(failure, clock.now()))) return null;
    const [notification, user] = await Promise.all([
      notifications.find(failure.userId, failure.notificationId),
      identity.getUser(failure.userId),
    ]);
    let outcome: Outcome;
    let error = '';
    try {
      outcome = notification && user ? await this.resend(failure, user, notification) : 'skipped';
    } catch (err) {
      outcome = 'failed';
      error = describeError(err);
    }
    if (outcome === 'sent') await failures.markSent(failure.id, clock.now());
    else if (outcome === 'skipped') await failures.dismissOne(failure.id, clock.now());
    else await failures.markFailed(failure.id, error, clock.now());
    return outcome;
  }

  // Throws when the copy is refused again.
  private async resend(
    failure: DeliveryFailure,
    user: UserSummary,
    notification: Notification,
  ): Promise<'sent' | 'skipped'> {
    if (failure.channel !== 'push') {
      return (await this.deps.channels.send(failure.channel, user, notification)) ? 'sent' : 'skipped';
    }
    if (!this.deps.push) throw new Error('Push notifications are switched off');
    const outcome = await this.deps.push.send(notification);
    if (typeof outcome === 'object') throw new Error(outcome.error);
    return outcome === 'sent' ? 'sent' : 'skipped';
  }
}
