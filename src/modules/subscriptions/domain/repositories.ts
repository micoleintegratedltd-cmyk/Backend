import type { Kobo } from '../../../shared/kernel/index.js';
import type { Plan, PlanCode } from './plan.js';
import type { Invoice, InvoiceStatus, Subscription, SubscriptionStatus } from './subscription.js';

export interface PlanRepository {
  // Every plan, with the stored price or the default one.
  list(): Promise<Plan[]>;
  find(code: PlanCode): Promise<Plan>;
  save(code: PlanCode, price: { monthlyKobo: Kobo; yearlyDiscountPercent: number }, at: Date): Promise<Plan>;
}

export interface SubscriptionRepository {
  find(ownerId: string): Promise<Subscription | null>;
  // Holds every change to this business's plan until the transaction ends, even before it has a row.
  lock(ownerId: string): Promise<Subscription | null>;
  save(subscription: Subscription): Promise<Subscription>;
  list(filter: { status?: SubscriptionStatus; limit: number }): Promise<Subscription[]>;
  // Active plans that will renew, end before `before` and have no unpaid invoice yet.
  renewingBefore(before: Date, limit: number): Promise<Subscription[]>;
  // Active plans whose period has ended.
  periodEnded(now: Date, limit: number): Promise<Subscription[]>;
  // Plans whose grace period has run out.
  graceOver(now: Date, limit: number): Promise<Subscription[]>;
}

export type NewInvoice = Omit<Invoice, 'id' | 'status' | 'paymentId' | 'paidAt'>;

export interface InvoiceRepository {
  create(invoice: NewInvoice): Promise<Invoice>;
  find(invoiceId: string): Promise<Invoice | null>;
  lock(invoiceId: string): Promise<Invoice | null>;
  update(
    invoiceId: string,
    changes: Partial<Pick<Invoice, 'status' | 'paymentId' | 'paidAt' | 'periodStart' | 'periodEnd'>>,
  ): Promise<Invoice>;
  // The business's unpaid invoice. There is at most one.
  openFor(ownerId: string): Promise<Invoice | null>;
  // The paid invoice for the period that is running now, to work out credit when changing plans.
  paidFor(ownerId: string, periodEnd: Date): Promise<Invoice | null>;
  listFor(ownerId: string, statuses: InvoiceStatus[], limit: number): Promise<Invoice[]>;
}

export interface LeadUsageRepository {
  // Adds one lead for the month and returns the new count. Two leads at once can't both see the old count.
  add(ownerId: string, month: string): Promise<number>;
  used(ownerId: string, month: string): Promise<number>;
}
