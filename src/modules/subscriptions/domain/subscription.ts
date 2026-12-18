import type { Kobo } from '../../../shared/kernel/index.js';
import type { BillingInterval, PaidPlan, PlanCode } from './plan.js';

export type SubscriptionStatus = 'active' | 'grace' | 'ended';

export interface Subscription {
  ownerId: string;
  plan: PaidPlan;
  interval: BillingInterval;
  status: SubscriptionStatus;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: Date | null;
  // Business Plus only: the AskMico admin who looks after the business.
  accountManagerId: string | null;
  createdAt: Date;
}

export type InvoiceKind = 'new' | 'renewal';
export type InvoiceStatus = 'open' | 'paid' | 'void';

export interface Invoice {
  id: string;
  ownerId: string;
  plan: PaidPlan;
  interval: BillingInterval;
  kind: InvoiceKind;
  priceKobo: Kobo;
  creditKobo: Kobo;
  amountKobo: Kobo;
  status: InvoiceStatus;
  paymentId: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  dueAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
}

// The plan the business gets right now. A plan in its grace period still works; an ended one is Free.
export const effectivePlan = (subscription: Subscription | null): PlanCode =>
  subscription && subscription.status !== 'ended' ? subscription.plan : 'free';

const LAGOS_OFFSET_MS = 60 * 60 * 1000;
// The Lagos calendar month, like 2026-12, that leads are counted in. Lagos is UTC+1 all year.
export const leadMonth = (now: Date): string =>
  new Date(now.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 7);
