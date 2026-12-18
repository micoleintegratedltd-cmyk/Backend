import { shortRef } from '../../../shared/kernel/index.js';
import { PLAN_FEATURES, PLAN_NAMES, priceFor, type Plan } from '../domain/plan.js';
import { effectivePlan, type Invoice, type Subscription } from '../domain/subscription.js';
import type { LeadUsage } from './lead-service.js';

export const toPlanView = (plan: Plan) => ({
  code: plan.code,
  name: PLAN_NAMES[plan.code],
  monthlyKobo: priceFor(plan, 'monthly'),
  yearlyKobo: priceFor(plan, 'yearly'),
  yearlyDiscountPercent: plan.yearlyDiscountPercent,
  features: PLAN_FEATURES[plan.code],
});

export const toInvoiceView = (invoice: Invoice) => ({
  id: invoice.id,
  reference: shortRef('INV', invoice.id),
  plan: invoice.plan,
  planName: PLAN_NAMES[invoice.plan],
  interval: invoice.interval,
  kind: invoice.kind,
  priceKobo: invoice.priceKobo,
  creditKobo: invoice.creditKobo,
  amountKobo: invoice.amountKobo,
  status: invoice.status,
  // Pay it with POST /payments/{paymentId}/checkout, like any other payment.
  paymentId: invoice.paymentId,
  periodStart: invoice.periodStart,
  periodEnd: invoice.periodEnd,
  dueAt: invoice.dueAt,
  paidAt: invoice.paidAt,
  createdAt: invoice.createdAt,
});

// The business's plan screen: what it is on, when it renews, what it owes and its leads this month.
export function toOverview(
  subscription: Subscription | null,
  openInvoice: Invoice | null,
  history: Invoice[],
  leads: LeadUsage,
  manager: { fullName: string; email: string } | null,
) {
  const plan = effectivePlan(subscription);
  const running = subscription && subscription.status !== 'ended' ? subscription : null;
  return {
    plan,
    planName: PLAN_NAMES[plan],
    status: running?.status ?? 'free',
    interval: running?.interval ?? null,
    currentPeriodEnd: running?.currentPeriodEnd ?? null,
    renewsAt: running && !running.cancelAtPeriodEnd ? running.currentPeriodEnd : null,
    cancelAtPeriodEnd: running?.cancelAtPeriodEnd ?? false,
    graceEndsAt: running?.graceEndsAt ?? null,
    features: PLAN_FEATURES[plan],
    leads,
    // Only Business Plus has one.
    accountManager: plan === 'plus' && manager ? { name: manager.fullName, email: manager.email } : null,
    openInvoice: openInvoice ? toInvoiceView(openInvoice) : null,
    history: history.map(toInvoiceView),
  };
}

export const toSubscriptionRow = (subscription: Subscription, name: string | null) => ({
  ownerId: subscription.ownerId,
  businessName: name,
  plan: subscription.plan,
  interval: subscription.interval,
  status: subscription.status,
  currentPeriodEnd: subscription.currentPeriodEnd,
  cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
  graceEndsAt: subscription.graceEndsAt,
  accountManagerId: subscription.accountManagerId,
});
