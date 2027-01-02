import type { EventBus } from '../../../shared/events/index.js';
import { firstName, formatNaira, isProviderRole } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { Channel, Draft } from '../domain/notification.js';
import { JOB_RULES } from './job-rules.js';
import type { Notifier } from './notifier.js';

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

  events.subscribe('payments.payment_short', (event) =>
    notifier.later(() => [
      draft(
        event.payerId,
        'customer',
        'payment_short',
        'Please pay again',
        `We received ${formatNaira(event.receivedKobo)} but ${formatNaira(event.expectedKobo)} was due. We're sending your money back. Please pay the full amount again in the app.`,
        { jobId: event.jobId, paymentId: event.newPaymentId },
        ['email', 'sms'],
      ),
    ]),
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

  // Everyone on the other side of the chat hears about it; the sender's own team see it live instead.
  events.subscribe('messaging.message_sent', (event) =>
    notifier.later(async () => {
      const title = `New message from ${await nameOf(event.senderId)}`;
      const drafts = [];
      for (const recipientId of event.recipientIds) {
        const recipient = await identity.getUser(recipientId);
        const as = recipient?.roles.some(isProviderRole) ? 'provider' : 'customer';
        const notice = draft(recipientId, as, 'new_message', title, event.preview, {
          conversationId: event.conversationId,
        });
        drafts.push(
          event.emailBody ? { ...notice, channels: ['email' as const], emailBody: event.emailBody } : notice,
        );
      }
      return drafts;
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

  events.subscribe('businesses.service_reviewed', (event) =>
    notifier.later(() => [
      draft(
        event.ownerId,
        'provider',
        event.decision === 'returned' ? 'service_returned' : 'service_rejected',
        event.decision === 'returned' ? 'Your service needs changes' : 'Your service was rejected',
        event.decision === 'returned'
          ? `"${event.title}" is off your business page until you fix it: ${event.note}`
          : `"${event.title}" was removed from your business page: ${event.note}`,
        { serviceId: event.serviceId },
        ['email'],
      ),
    ]),
  );

  events.subscribe('verification.activity', (event) =>
    notifier.later(() => {
      const data = { caseId: event.caseId };
      const provider = (type: string, title: string, body: string, channels: Channel[] = ['email']) =>
        draft(event.subjectId, 'provider', type, title, body, data, channels);
      const officer = (type: string, title: string, body: string) =>
        event.officerId ? [draft(event.officerId, 'provider', type, title, body, data)] : [];
      switch (event.type) {
        case 'documents_need_replacing':
          return [
            provider(
              'verification_documents',
              'Replace a verification document',
              `AskMico needs a new copy of a document: ${event.note ?? 'see your verification centre'}`,
            ),
          ];
        case 'officer_assigned':
          return officer('case_assigned', 'New case assigned', 'A verification case was assigned to you.');
        case 'visit_planned':
          return [
            provider(
              'verification_visit',
              'A verification visit is planned',
              'An AskMico officer wants to visit. Confirm the time or ask for another in the app.',
            ),
          ];
        case 'visit_confirmed':
          return officer('visit_confirmed', 'Visit confirmed', 'The provider confirmed your visit time.');
        case 'visit_change_requested':
          return officer('visit_change', 'Provider asked for another time', event.note ?? 'Plan a new time.');
        case 'rework_requested':
          return officer('case_rework', 'Admin needs more information', event.note ?? 'Open the case.');
        case 'rework_expired':
          return officer(
            'case_rework_expired',
            'Rework time ran out',
            'The case is paused and back with admin.',
          );
        case 'decided': {
          const titles = {
            approved: 'You are verified',
            rejected: 'Verification was not approved',
            review_required: 'Your verification needs changes',
            suspended: 'Your account is suspended',
          } as const;
          const decision = event.decision ?? 'review_required';
          // Artisans already get an email and a text with the reason from their application, so they only
          // need this one in the app. That email doesn't cover a suspension, so that one still goes out.
          const emailed = event.subjectType !== 'artisan' || decision === 'suspended';
          return [
            provider(
              `verification_${decision}`,
              titles[decision],
              event.note ?? 'Open your verification centre.',
              emailed ? ['email'] : [],
            ),
            ...officer(
              'case_outcome',
              'Outcome recorded',
              `Admin recorded ${decision.replace('_', ' ')} on your case.`,
            ),
          ];
        }
      }
    }),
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
      if (event.openedBy === 'provider')
        return [
          draft(
            event.providerId,
            'provider',
            'dispute_opened',
            'Dispute opened',
            'The payment stays on hold while AskMico looks into it.',
            data,
          ),
          draft(
            event.customerId,
            'customer',
            'dispute_opened',
            'Your provider raised a dispute',
            'The payment is on hold. Give your side within 24 hours in the app.',
            data,
            ['email', 'sms'],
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

  // The other side hears that the dispute was taken back and the job carries on.
  events.subscribe('disputes.withdrawn', (event) =>
    notifier.later(() => {
      if (event.kind !== 'dispute') return [];
      const data = { jobId: event.jobId, caseId: event.caseId };
      const body = 'The dispute was withdrawn and the job carries on from where it was.';
      return event.openedBy === 'customer'
        ? [
            draft(event.providerId, 'provider', 'dispute_withdrawn', 'Dispute withdrawn', body, data, [
              'email',
            ]),
          ]
        : [
            draft(event.customerId, 'customer', 'dispute_withdrawn', 'Dispute withdrawn', body, data, [
              'email',
            ]),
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
  // An admin given a case, a side asked for evidence, or a provider contacted, warned or suspended over a report.
  events.subscribe('disputes.admin_action', (event) =>
    notifier.later(() => {
      const data = { jobId: event.jobId, caseId: event.caseId };
      const date = event.until?.toLocaleDateString('en-NG', {
        day: 'numeric',
        month: 'long',
        timeZone: 'Africa/Lagos',
      });
      const send = (type: string, title: string, body: string, channels: Channel[] = ['email']) => [
        draft(event.recipientId, event.as, type, title, body, data, channels),
      ];
      switch (event.type) {
        case 'owner_assigned':
          return send(
            'case_assigned',
            'Case assigned to you',
            'A dispute or report was given to you to look after.',
            [],
          );
        case 'evidence_requested':
          return send(
            'evidence_requested',
            'AskMico needs more evidence',
            `${event.message ?? ''} Add it to the case in the app by ${date}.`.trim(),
            ['email', 'sms'],
          );
        case 'provider_contacted':
          return send('askmico_message', 'A message from AskMico', event.message ?? '');
        case 'warned':
          return send('askmico_warning', 'A warning from AskMico', event.message ?? '', ['email', 'sms']);
        case 'suspended':
          return send(
            'account_suspended',
            'Your account is suspended',
            `Your AskMico account is suspended until ${date}: ${event.message ?? ''}`,
            ['email', 'sms'],
          );
      }
    }),
  );

  events.subscribe('subscriptions.activity', (event) =>
    notifier.later(async () => {
      const plan = event.plan === 'plus' ? 'Business Plus' : 'Business Premium';
      const date = event.at ? event.at.toISOString().slice(0, 10) : null;
      const data = { plan: event.plan, paymentId: event.paymentId ?? null };
      const note = (type: string, title: string, body: string) => [
        draft(event.ownerId, 'provider', type, title, body, data, ['email']),
      ];
      switch (event.type) {
        case 'activated':
          return note('plan_activated', `${plan} is on`, `Your ${plan} plan is active until ${date}.`);
        case 'renewed':
          return note('plan_renewed', `${plan} renewed`, `Thanks. Your ${plan} plan now runs until ${date}.`);
        case 'renewal_due':
          return note(
            'plan_renewal_due',
            `Renew ${plan}`,
            `Your ${plan} plan renews on ${date}. Pay ${formatNaira(event.amountKobo ?? 0)} in the app to keep it.`,
          );
        case 'grace_started':
          return note(
            'plan_overdue',
            `${plan} renewal is overdue`,
            `Pay by ${date} to keep ${plan}. After that your business goes back to the Free plan.`,
          );
        case 'lapsed':
          return note(
            'plan_ended',
            'You are on the Free plan',
            `Your ${plan} plan has ended. You can upgrade again any time.`,
          );
        case 'cancelled':
          return note(
            'plan_cancelled',
            `${plan} cancelled`,
            `Your ${plan} plan stays on until ${date} and won't renew.`,
          );
        case 'resumed':
          return note('plan_resumed', `${plan} will renew`, `Your ${plan} plan will renew on ${date}.`);
        case 'manager_assigned': {
          if (!event.managerId) return [];
          const manager = await nameOf(event.managerId);
          return [
            ...note(
              'account_manager',
              'Meet your account manager',
              `${manager} from AskMico now looks after your business. Find their details on your plan screen.`,
            ),
            draft(
              event.managerId,
              'provider',
              'account_assigned',
              'New business to look after',
              'A Business Plus account was given to you. Open the admin subscriptions list to see it.',
              { ownerId: event.ownerId },
            ),
          ];
        }
      }
    }),
  );
  events.subscribe('agencies.activity', (event) =>
    notifier.later(() => {
      const data = { jobId: event.jobId };
      const staff = (type: string, title: string, body: string) =>
        event.staffUserId ? [draft(event.staffUserId, 'provider', type, title, body, data, ['sms'])] : [];
      const owner = (type: string, title: string, body: string) => [
        draft(event.agencyId, 'provider', type, title, body, data, ['email']),
      ];
      const name = event.staffName.split(' ')[0] ?? event.staffName;
      switch (event.type) {
        case 'assigned':
          return staff(
            'job_assigned',
            'New job assigned',
            'You have a new job. Acknowledge it within 2 hours.',
          );
        case 'declined':
          return owner(
            'assignment_declined',
            `${name} declined a job`,
            `Reason: ${event.note ?? 'none given'}. Pick someone else.`,
          );
        case 'expired':
          return owner(
            'assignment_expired',
            `${name} didn't answer`,
            'The 2 hours to acknowledge ran out. Pick someone else.',
          );
        case 'work_submitted':
          return owner(
            'work_submitted',
            `${name} finished a job`,
            'Check the proof, then approve it or send it back.',
          );
        case 'work_returned':
          return staff(
            'work_returned',
            'Work sent back',
            event.note ?? 'The agency needs you to fix something.',
          );
        case 'work_approved':
          return staff(
            'work_approved',
            'Work approved',
            'The agency approved your work. The customer will now confirm.',
          );
        case 'problem_reported':
          return owner(
            'staff_problem',
            `${name} reported a problem`,
            event.note ?? 'Open the job to see it.',
          );
        case 'invite_declined':
          return owner(
            'invite_declined',
            `${event.staffName} declined your invite`,
            `Reason: ${event.note ?? 'none given'}.`,
          );
        case 'finance_note':
          return owner(
            'finance_note',
            `A note from ${name}`,
            event.note ?? 'Open your finance notes to read it.',
          );
      }
    }),
  );
  events.subscribe('products.reviewed', (event) =>
    notifier.later(() => [
      event.decision === 'approved'
        ? draft(
            event.vendorId,
            'provider',
            'product_approved',
            'Product approved',
            `"${event.name}" is now on sale.`,
            {
              productId: event.productId,
            },
          )
        : draft(
            event.vendorId,
            'provider',
            'product_rejected',
            'Product needs changes',
            `"${event.name}" was not approved: ${event.note ?? 'see the product for details'}. Fix it and send it again.`,
            { productId: event.productId },
            ['email'],
          ),
    ]),
  );

  events.subscribe('products.stock_alert', (event) =>
    notifier.later(() => [
      draft(
        event.vendorId,
        'provider',
        event.level === 'out' ? 'stock_out' : 'stock_low',
        event.level === 'out' ? 'Out of stock' : 'Running low',
        event.level === 'out'
          ? `"${event.name}" is out of stock and hidden from customers until you restock.`
          : `Only ${event.stock} left of "${event.name}".`,
        { productId: event.productId },
      ),
    ]),
  );
  events.subscribe('orders.activity', (event) =>
    notifier.later(() => {
      const ref = typeof event.data['reference'] === 'string' ? event.data['reference'] : 'your order';
      const data = { orderId: event.orderId };
      const customer = (type: string, title: string, body: string, channels: Channel[] = []) =>
        draft(event.customerId, 'customer', type, title, body, data, channels);
      const vendor = (type: string, title: string, body: string, channels: Channel[] = []) =>
        draft(event.vendorId, 'provider', type, title, body, data, channels);
      const refunded = formatNaira(Number(event.data['refundedKobo'] ?? 0));
      switch (event.type) {
        case 'order_paid':
          return [
            customer(
              'order_paid',
              'Payment received',
              `We have your payment for ${ref}. The store will confirm it soon.`,
            ),
            vendor('order_new', `New order ${ref}`, 'A customer paid. Accept it within 2 hours.', [
              'sms',
              'email',
            ]),
          ];
        case 'order_accepted':
          return [customer('order_accepted', 'Order accepted', `The store is preparing ${ref}.`)];
        case 'order_rejected':
          return [
            customer(
              'order_rejected',
              'Order not accepted',
              `The store couldn't fill ${ref}. ${refunded} is on its way back to you.`,
              ['email'],
            ),
          ];
        case 'order_expired':
          return [
            customer(
              'order_expired',
              'Order refunded',
              `The store didn't accept ${ref} in time. ${refunded} is on its way back to you.`,
              ['email'],
            ),
            vendor(
              'order_missed',
              `Missed order ${ref}`,
              "You didn't accept this order within 2 hours, so it was refunded.",
            ),
          ];
        case 'order_unpaid':
          return [
            customer(
              'order_unpaid',
              'Order not paid',
              `${ref} wasn't paid in time, so we let the items go. Your cart still has them.`,
            ),
          ];
        case 'order_ready':
          return [
            customer('order_ready', 'Ready for pickup', `${ref} is ready. Pick it up from the store.`, [
              'sms',
            ]),
          ];
        case 'order_dispatched':
          return [customer('order_dispatched', 'On its way', `${ref} is out for delivery.`, ['sms'])];
        case 'order_delivered':
          return [
            customer(
              'order_delivered',
              'Delivered',
              `Confirm ${ref} in the app, or report a problem within 3 days.`,
            ),
          ];
        case 'order_confirmed':
        case 'order_auto_confirmed':
          return [
            vendor(
              'order_paid_out',
              `${ref} completed`,
              `${formatNaira(Number(event.data['paidKobo'] ?? 0))} is on its way to your bank.`,
            ),
          ];
        case 'cancel_requested':
          return [
            vendor(
              'order_cancel_request',
              `Cancel request for ${ref}`,
              'The customer wants to cancel this order. Agree or decline in the app.',
              ['sms'],
            ),
          ];
        case 'cancel_declined':
          return [
            customer(
              'order_cancel_declined',
              'Cancel request declined',
              `The store is going ahead with ${ref}.`,
            ),
          ];
        case 'order_cancelled':
          return event.data['by'] === 'vendor'
            ? [
                customer(
                  'order_cancelled',
                  'Order cancelled',
                  `The store cancelled ${ref}. ${refunded} is on its way back to you.`,
                  ['email'],
                ),
              ]
            : [vendor('order_cancelled', `${ref} cancelled`, 'The customer cancelled this order.')];
        case 'issue_reported':
          return [
            vendor(
              'order_issue',
              `Problem with ${ref}`,
              'The customer reported a problem. Send a replacement or give some money back.',
              ['sms', 'email'],
            ),
          ];
        case 'issue_replacing':
          return [
            customer('order_issue_replacing', 'Replacement on the way', `The store is replacing ${ref}.`),
          ];
        case 'issue_refunded':
          return [
            customer('order_issue_refunded', 'Part refund', `The store gave back ${refunded} for ${ref}.`),
          ];
        case 'issue_escalated':
          return [
            vendor(
              'order_issue_escalated',
              `AskMico is reviewing ${ref}`,
              'The customer asked AskMico to decide. The money stays held until then.',
            ),
          ];
        case 'issue_decided':
          return [
            customer('order_issue_decided', 'AskMico decided', `${refunded} of ${ref} comes back to you.`, [
              'email',
            ]),
            vendor(
              'order_issue_decided',
              'AskMico decided',
              `${formatNaira(Number(event.data['paidKobo'] ?? 0))} of ${ref} is paid to you.`,
              ['email'],
            ),
          ];
        case 'order_reviewed':
          return [
            vendor(
              'order_reviewed',
              'New review',
              `A customer rated your store ${Number(event.data['rating'] ?? 0)} stars.`,
            ),
          ];
        default:
          return [];
      }
    }),
  );
}
