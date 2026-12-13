import type { EventBus, EventMap } from '../../../shared/events/index.js';
import { firstName, formatNaira } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { Channel, Draft } from '../domain/notification.js';
import type { Notifier } from './notifier.js';

type Activity = EventMap['jobs.activity'];
type To = 'customer' | 'provider' | 'both';

interface JobRule {
  to: To | ((event: Activity) => To | null);
  title: string;
  body: (c: { title: string; customer: string; provider: string; data: Record<string, unknown> }) => string;
  channels?: Channel[];
}

const money = (value: unknown) => formatNaira(Number(value ?? 0));
const when = (value: unknown) =>
  new Date(String(value)).toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
// Whoever didn't do it hears about it.
const otherSide = (event: Activity): To | null =>
  event.actor === 'customer' ? 'provider' : event.actor === 'provider' ? 'customer' : null;

const JOB_RULES: Record<string, JobRule> = {
  job_opened: {
    to: 'customer',
    title: 'An artisan is interested',
    body: (c) => `${c.provider} accepted your request "${c.title}" and is preparing a quote.`,
  },
  quote_sent: {
    to: 'customer',
    title: 'You have a quote',
    body: (c) => `${c.provider} quoted ${money(c.data['totalKobo'])} for "${c.title}".`,
    channels: ['email', 'sms'],
  },
  quote_changes_requested: {
    to: 'provider',
    title: 'Changes requested on your quote',
    body: (c) => `${c.customer} asked you to look at your quote for "${c.title}" again.`,
    channels: ['email'],
  },
  quote_accepted: {
    to: 'provider',
    title: 'Your quote was accepted',
    body: (c) => `${c.customer} accepted your quote of ${money(c.data['totalKobo'])} for "${c.title}".`,
    channels: ['email', 'sms'],
  },
  quote_rejected: {
    to: 'provider',
    title: 'Your quote was declined',
    body: (c) => `${c.customer} declined your quote for "${c.title}".`,
  },
  quote_kept: {
    to: 'customer',
    title: 'Your price stays the same',
    body: (c) => `${c.provider} checked the site and is keeping the agreed price for "${c.title}".`,
  },
  payment_received: {
    to: (event) => (event.data['purpose'] === 'deposit' ? 'both' : 'provider'),
    title: 'Payment secured in escrow',
    body: (c) => `The payment for "${c.title}" is held safely by AskMico until the work is done.`,
    channels: ['sms'],
  },
  visit_proposed: {
    to: otherSide,
    title: 'Visit time suggested',
    body: (c) => `A site visit for "${c.title}" was suggested for ${when(c.data['startsAt'])}.`,
    channels: ['sms'],
  },
  visit_rescheduled: {
    to: otherSide,
    title: 'New visit time suggested',
    body: (c) => `The site visit for "${c.title}" was moved to ${when(c.data['startsAt'])}.`,
    channels: ['sms'],
  },
  visit_booked: {
    to: otherSide,
    title: 'Site visit booked',
    body: (c) => `The site visit for "${c.title}" is booked for ${when(c.data['startsAt'])}.`,
    channels: ['email', 'sms'],
  },
  visit_declined: {
    to: 'customer',
    title: "Your artisan can't make it",
    body: (c) =>
      `${c.provider} can't do "${c.title}". Your money is being refunded in full, and you can pick another artisan.`,
    channels: ['email', 'sms'],
  },
  visit_checked_in: {
    to: 'customer',
    title: 'Your artisan has arrived',
    body: (c) => `${c.provider} checked in for the site visit for "${c.title}".`,
    channels: ['sms'],
  },
  work_started: {
    to: 'customer',
    title: 'Work has started',
    body: (c) => `${c.provider} started work on "${c.title}".`,
  },
  task_done: {
    to: 'customer',
    title: 'Progress on your job',
    body: (c) =>
      `${c.provider} finished "${String(c.data['title'])}" (${String(c.data['done'])} of ${String(c.data['total'])}).`,
  },
  progress_update: {
    to: 'customer',
    title: 'New progress update',
    body: (c) => `${c.provider} posted an update on "${c.title}".`,
  },
  completion_requested: {
    to: 'customer',
    title: 'Please confirm the job is done',
    body: (c) =>
      `${c.provider} has finished "${c.title}". Confirm within 24 hours or raise a dispute, otherwise the payment is released.`,
    channels: ['email', 'sms'],
  },
  job_confirmed: {
    to: 'provider',
    title: 'Job confirmed',
    body: (c) =>
      `${c.customer} confirmed "${c.title}". Your payment of ${money(c.data['releasedKobo'])} has been released.`,
    channels: ['email', 'sms'],
  },
  auto_released: {
    to: 'both',
    title: 'Payment released',
    body: (c) => `The 24 hours to confirm "${c.title}" passed, so the payment was released to ${c.provider}.`,
    channels: ['email'],
  },
  job_cancelled: {
    to: otherSide,
    title: 'Job cancelled',
    body: (c) => `"${c.title}" was cancelled. Any money due back is on its way.`,
    channels: ['email'],
  },
  change_requested: {
    to: 'provider',
    title: 'Extra work requested',
    body: (c) => `${c.customer} asked for extra work on "${c.title}". Price it in the app.`,
  },
  change_proposed: {
    to: (event) => (event.data['status'] === 'awaiting_customer' ? 'customer' : null),
    title: 'Change to your job',
    body: (c) =>
      `${c.provider} says "${c.title}" needs more work. The new total would be ${money(c.data['newTotalKobo'])}.`,
    channels: ['sms'],
  },
  change_priced: {
    to: (event) => (event.data['status'] === 'awaiting_customer' ? 'customer' : null),
    title: 'Extra work priced',
    body: (c) =>
      `${c.provider} priced the extra work on "${c.title}". The new total would be ${money(c.data['newTotalKobo'])}.`,
    channels: ['sms'],
  },
  change_review_passed: {
    to: 'customer',
    title: 'Change to your job',
    body: (c) =>
      `AskMico checked a change to "${c.title}". The new total would be ${money(c.data['newTotalKobo'])}.`,
    channels: ['sms'],
  },
  change_review_failed: {
    to: 'provider',
    title: 'Change not approved',
    body: (c) => `AskMico did not approve your change to "${c.title}".`,
    channels: ['email'],
  },
  change_approved: {
    to: 'provider',
    title: 'Change approved',
    body: (c) => `${c.customer} approved the change to "${c.title}".`,
    channels: ['sms'],
  },
  change_declined: {
    to: 'provider',
    title: 'Change declined',
    body: (c) => `${c.customer} declined the change to "${c.title}".`,
    channels: ['email'],
  },
  change_withdrawn: {
    to: otherSide,
    title: 'Change withdrawn',
    body: (c) => `A change to "${c.title}" was withdrawn.`,
  },
  late_payment_refunded: {
    to: 'customer',
    title: 'Payment refunded',
    body: (c) => `Your payment arrived after "${c.title}" was closed, so it is being refunded.`,
    channels: ['email'],
  },
  held_fare_settled: {
    to: 'both',
    title: 'Transport fare settled',
    body: (c) => `AskMico decided who keeps the transport fare for "${c.title}".`,
    channels: ['email'],
  },
};

// Turns events from the rest of the app into notifications.
export function subscribeNotifications(deps: {
  events: EventBus;
  notifier: Notifier;
  identity: IdentityApi;
  jobs: JobsApi;
}): void {
  const { events, notifier, identity, jobs } = deps;
  const nameOf = async (userId: string) => {
    const user = await identity.getUser(userId);
    return user ? firstName(user.fullName) : 'Someone';
  };
  const draft = (
    userId: string,
    as: 'customer' | 'provider',
    type: string,
    title: string,
    body: string,
    data: Record<string, unknown>,
    channels: Channel[] = [],
  ): Draft => ({ userId, as, type, title, body, data, channels });

  events.subscribe('jobs.activity', (event) =>
    notifier.later(async () => {
      const rule = JOB_RULES[event.type];
      const to = rule ? (typeof rule.to === 'function' ? rule.to(event) : rule.to) : null;
      if (!rule || !to) return [];
      const [job, customer, provider] = await Promise.all([
        jobs.get(event.jobId),
        nameOf(event.customerId),
        nameOf(event.providerId),
      ]);
      const body = rule.body({ title: job?.title ?? 'your job', customer, provider, data: event.data });
      const data = { jobId: event.jobId };
      const list: Draft[] = [];
      if (to !== 'provider')
        list.push(draft(event.customerId, 'customer', event.type, rule.title, body, data, rule.channels));
      if (to !== 'customer')
        list.push(draft(event.providerId, 'provider', event.type, rule.title, body, data, rule.channels));
      return list;
    }),
  );

  events.subscribe('projects.requests_sent', (event) =>
    notifier.later(() =>
      event.providerIds.map((providerId) =>
        draft(
          providerId,
          'provider',
          'new_request',
          'New job request',
          `A customer near you needs help: "${event.title}". Open the app to accept or decline.`,
          { projectId: event.projectId },
          ['email', 'sms'],
        ),
      ),
    ),
  );

  events.subscribe('projects.request_declined', (event) =>
    notifier.later(() => [
      draft(
        event.customerId,
        'customer',
        'request_declined',
        'An artisan is unavailable',
        `One artisan can't take "${event.title}". You can send it to more artisans from the project.`,
        { projectId: event.projectId },
      ),
    ]),
  );

  events.subscribe('payments.money_sent', (event) =>
    notifier.later(() => {
      const amount = formatNaira(event.amountKobo);
      const body =
        event.channel === 'card'
          ? `${amount} has been refunded to your card.`
          : `${amount} is on its way to your ${event.bankName ?? 'bank'} account ending ${event.lastFour ?? ''}.`.trim();
      const as = event.purpose === 'earnings' ? 'provider' : 'customer';
      const title = event.purpose === 'earnings' ? 'Payment sent' : 'Refund sent';
      return [
        draft(event.recipientId, as, `money_sent_${event.purpose}`, title, body, { jobId: event.jobId }, [
          'email',
          'sms',
        ]),
      ];
    }),
  );

  events.subscribe('payments.payout_failed', (event) =>
    notifier.later(() => [
      draft(
        event.recipientId,
        'provider',
        'payout_failed',
        "We couldn't send your money",
        `We couldn't send ${formatNaira(event.amountKobo)} to your bank. Check your bank details in the app; we'll try again.`,
        { payoutId: event.payoutId },
        ['email'],
      ),
    ]),
  );

  events.subscribe('payments.transfer_rejected', (event) =>
    notifier.later(() => [
      draft(
        event.payerId,
        'customer',
        'transfer_rejected',
        "We couldn't confirm your transfer",
        `We couldn't match your bank transfer to a payment: ${event.reason}. Please upload a clearer receipt or pay by card.`,
        { jobId: event.jobId, paymentId: event.paymentId },
        ['email', 'sms'],
      ),
    ]),
  );

  events.subscribe('messaging.message_sent', (event) =>
    notifier.later(async () => {
      const recipient = await identity.getUser(event.recipientId);
      const as = recipient?.roles.includes('artisan') ? 'provider' : 'customer';
      return [
        draft(
          event.recipientId,
          as,
          'new_message',
          `New message from ${await nameOf(event.senderId)}`,
          event.preview,
          {
            conversationId: event.conversationId,
          },
        ),
      ];
    }),
  );

  events.subscribe('reviews.posted', (event) =>
    notifier.later(async () => [
      draft(
        event.subjectId,
        event.direction === 'customer_to_provider' ? 'provider' : 'customer',
        'review_received',
        'You have a new review',
        `${await nameOf(event.authorId)} rated you ${event.overall} out of 5.`,
        { jobId: event.jobId, reviewId: event.reviewId },
      ),
    ]),
  );

  events.subscribe('disputes.opened', (event) =>
    notifier.later(() => {
      const data = { jobId: event.jobId, caseId: event.caseId };
      if (event.kind === 'extra_money')
        return [
          draft(
            event.customerId,
            'customer',
            'report_received',
            'Report received',
            'Thanks for telling us. AskMico will look into it and keep it private.',
            data,
          ),
        ];
      return [
        draft(
          event.customerId,
          'customer',
          'dispute_opened',
          'Dispute opened',
          'Your payment is on hold while AskMico looks into it.',
          data,
        ),
        draft(
          event.providerId,
          'provider',
          'dispute_opened',
          'A customer raised a dispute',
          'The payment is on hold. Give your side within 24 hours in the app.',
          data,
          ['email', 'sms'],
        ),
      ];
    }),
  );

  events.subscribe('disputes.decided', (event) =>
    notifier.later(() => {
      const data = { jobId: event.jobId, caseId: event.caseId };
      const body = 'AskMico has made a decision on your case. Open the app to see it.';
      const list = [
        draft(event.customerId, 'customer', 'case_decided', 'Case decided', body, data, ['email']),
      ];
      if (event.kind === 'dispute')
        list.push(draft(event.providerId, 'provider', 'case_decided', 'Case decided', body, data, ['email']));
      return list;
    }),
  );
}
