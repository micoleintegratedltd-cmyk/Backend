import type { EventMap } from '../../../shared/events/index.js';
import { formatNaira } from '../../../shared/kernel/index.js';
import type { Channel } from '../domain/notification.js';

type Activity = EventMap['jobs.activity'];
type To = 'customer' | 'provider' | 'both';

interface JobRule {
  to: To | ((event: Activity) => To | null);
  title: string;
  body: (c: { title: string; customer: string; provider: string; data: Record<string, unknown> }) => string;
  channels?: Channel[];
}

const money = (value: unknown) => formatNaira(Number(value ?? 0));
const words = (value: unknown) => (typeof value === 'string' ? value : '');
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

// Who hears about each job event, and what the message says.
export const JOB_RULES: Record<string, JobRule> = {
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
  start_planned: {
    to: 'customer',
    title: 'Work start date set',
    body: (c) => `${c.provider} plans to start "${c.title}" on ${when(c.data['startsAt'])}.`,
    channels: ['sms'],
  },
  start_moved: {
    to: 'customer',
    title: 'Work start date changed',
    body: (c) => `${c.provider} moved the start of "${c.title}" to ${when(c.data['startsAt'])}.`,
    channels: ['sms'],
  },
  materials_plan_set: {
    to: 'provider',
    title: 'Materials update',
    body: (c) =>
      c.data['plan'] === 'myself'
        ? `${c.customer} will buy the materials for "${c.title}" themselves.`
        : `${c.customer} will buy the materials for "${c.title}" through the AskMico shop.`,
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
  cancelled_by_askmico: {
    to: 'both',
    title: 'Job cancelled by AskMico',
    body: (c) =>
      `AskMico cancelled "${c.title}" (${words(c.data['reason']).replace(/\.+$/, '')}). Any money due back is on its way.`,
    channels: ['email', 'sms'],
  },
  paused_by_askmico: {
    to: 'both',
    title: 'Job paused by AskMico',
    body: (c) =>
      `AskMico has paused "${c.title}" while it looks into something. The money stays safe in escrow until the job carries on.`,
    channels: ['email'],
  },
  resumed_by_askmico: {
    to: 'both',
    title: 'Job back on',
    body: (c) => `AskMico has resumed "${c.title}". You can carry on from where you stopped.`,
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
  early_payout_requested: {
    to: 'customer',
    title: 'Early payout request',
    body: (c) =>
      `${c.provider} asked for ${money(c.data['amountKobo'])} of your escrow now for "${c.title}": ${words(c.data['reason'])}. Accept or decline in the app.`,
    channels: ['sms'],
  },
  early_payout_released: {
    to: 'provider',
    title: 'Early payout sent',
    body: (c) =>
      `${c.customer} released ${money(c.data['amountKobo'])} early for "${c.title}". It is on its way to your bank.`,
  },
  early_payout_declined: {
    to: 'provider',
    title: 'Early payout declined',
    body: (c) =>
      `${c.customer} declined the early payout for "${c.title}". The money stays in escrow until the job is done.`,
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
