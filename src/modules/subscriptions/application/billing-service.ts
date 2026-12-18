import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock, Kobo } from '../../../shared/kernel/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import {
  alreadyOnPlan,
  downgradeAtPeriodEnd,
  notABusiness,
  nothingToCancel,
  notVerified,
} from '../domain/errors.js';
import {
  addPeriod,
  PLAN_FEATURES,
  PLAN_NAMES,
  PLAN_RANK,
  priceFor,
  unusedCredit,
  type BillingInterval,
  type PaidPlan,
  type PlanFeatures,
} from '../domain/plan.js';
import type { InvoiceRepository, PlanRepository, SubscriptionRepository } from '../domain/repositories.js';
import { effectivePlan, type Invoice, type Subscription } from '../domain/subscription.js';

// The smallest charge worth a checkout. When credit leaves less than this, the change waits for renewal.
const MIN_CHARGE_KOBO = 10_000;

export interface BillingServiceDeps {
  db: Database;
  plans: PlanRepository;
  subscriptions: SubscriptionRepository;
  invoices: InvoiceRepository;
  businesses: BusinessesApi;
  payments: PaymentsApi;
  events: EventBus;
  clock: Clock;
  logger: Logger;
}

// A business choosing, paying for, cancelling and resuming a premium plan.
export class BillingService {
  constructor(private readonly deps: BillingServiceDeps) {}

  current(ownerId: string): Promise<Subscription | null> {
    return this.deps.subscriptions.find(ownerId);
  }

  async features(ownerId: string): Promise<PlanFeatures> {
    return PLAN_FEATURES[effectivePlan(await this.deps.subscriptions.find(ownerId))];
  }

  openInvoice(ownerId: string): Promise<Invoice | null> {
    return this.deps.invoices.openFor(ownerId);
  }

  history(ownerId: string): Promise<Invoice[]> {
    return this.deps.invoices.listFor(ownerId, ['paid', 'open'], 50);
  }

  // Raises an invoice for the plan and asks for payment on Payaza. Moving up mid-period takes off credit
  // for the unused time; moving down waits for the period to end. Any older unpaid invoice is replaced.
  async checkout(ownerId: string, plan: PaidPlan, interval: BillingInterval): Promise<Invoice> {
    const { db, plans, subscriptions, invoices, businesses, clock } = this.deps;
    const business = await businesses.planSubject(ownerId);
    if (!business) throw notABusiness();
    if (!business.verified) throw notVerified();

    return db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      const running = current && current.status !== 'ended' ? current : null;
      const now = clock.now();
      const price = priceFor(await plans.find(plan), interval);
      const credit = running ? await this.creditFor(running, plan, interval, now) : 0;
      if (price - credit < MIN_CHARGE_KOBO) throw downgradeAtPeriodEnd();

      await this.voidOpen(ownerId);
      const invoice = await invoices.create({
        ownerId,
        plan,
        interval,
        kind: 'new',
        priceKobo: price,
        creditKobo: credit,
        amountKobo: price - credit,
        periodStart: null,
        periodEnd: null,
        dueAt: null,
        createdAt: now,
      });
      return this.requestPayment(invoice);
    });
  }

  // Stops the plan renewing. It keeps working to the end of the period, or ends now if it's already overdue.
  async cancel(ownerId: string): Promise<Subscription> {
    const { db, subscriptions, businesses, events } = this.deps;
    const { saved, ended } = await db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      if (!current || current.status === 'ended' || current.cancelAtPeriodEnd) throw nothingToCancel();
      await this.voidOpen(ownerId);
      if (current.status === 'grace') {
        await businesses.setPlan(ownerId, 'free');
        return {
          saved: await subscriptions.save({
            ...current,
            status: 'ended',
            graceEndsAt: null,
            accountManagerId: null,
          }),
          ended: true,
        };
      }
      return { saved: await subscriptions.save({ ...current, cancelAtPeriodEnd: true }), ended: false };
    });
    await events.publish('subscriptions.activity', {
      ownerId,
      type: ended ? 'lapsed' : 'cancelled',
      plan: saved.plan,
      at: ended ? null : saved.currentPeriodEnd,
    });
    return saved;
  }

  // Takes back a cancellation before the period ends. The renewal invoice follows a week before it does.
  async resume(ownerId: string): Promise<Subscription> {
    const { db, subscriptions, events } = this.deps;
    const saved = await db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      if (current?.status !== 'active' || !current.cancelAtPeriodEnd) throw nothingToCancel();
      return subscriptions.save({ ...current, cancelAtPeriodEnd: false });
    });
    await events.publish('subscriptions.activity', {
      ownerId,
      type: 'resumed',
      plan: saved.plan,
      at: saved.currentPeriodEnd,
    });
    return saved;
  }

  // Payaza confirmed the invoice's payment in full. A new plan starts now; a renewal carries on from the
  // end of the period it renews, even when paid during the grace period. Runs inside the payment's
  // transaction, and is safe to repeat.
  async invoicePaid(invoiceId: string, paymentId: string): Promise<void> {
    const { db, subscriptions, invoices, businesses, events, clock, logger } = this.deps;
    await db.transaction(async () => {
      const found = await invoices.find(invoiceId);
      if (!found) return logger.warn({ invoiceId, paymentId }, 'payment for an unknown invoice');
      const current = await subscriptions.lock(found.ownerId);
      const invoice = await invoices.lock(invoiceId);
      if (invoice?.status !== 'open' || invoice.paymentId !== paymentId) {
        return logger.warn(
          { invoiceId, paymentId, status: invoice?.status },
          'invoice paid twice or replaced',
        );
      }
      const now = clock.now();
      const renews = invoice.kind === 'renewal' && current !== null && current.status !== 'ended';
      const start = renews ? current.currentPeriodEnd : now;
      const end = addPeriod(start, invoice.interval);
      await invoices.update(invoiceId, { status: 'paid', paidAt: now, periodStart: start, periodEnd: end });
      await subscriptions.save({
        ownerId: invoice.ownerId,
        plan: invoice.plan,
        interval: invoice.interval,
        status: 'active',
        currentPeriodStart: start,
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        // A manager only comes with Business Plus.
        accountManagerId: invoice.plan === 'plus' ? (current?.accountManagerId ?? null) : null,
        createdAt: current?.createdAt ?? now,
      });
      await businesses.setPlan(invoice.ownerId, invoice.plan);
      await events.publish('subscriptions.activity', {
        ownerId: invoice.ownerId,
        type: renews ? 'renewed' : 'activated',
        plan: invoice.plan,
        paymentId,
        amountKobo: invoice.amountKobo,
        at: end,
      });
    });
  }

  // A short payment was sent back and payments asked for the full amount again on a new payment. The invoice
  // follows the new one, so the app opens the right checkout and paying it switches the plan on.
  async paymentReplaced(invoiceId: string, paymentId: string): Promise<void> {
    const invoice = await this.deps.invoices.lock(invoiceId);
    if (invoice?.status === 'open') await this.deps.invoices.update(invoiceId, { paymentId });
  }

  // Asks Payaza for the invoice's amount and keeps the payment on the invoice.
  async requestPayment(invoice: Invoice): Promise<Invoice> {
    const payment = await this.deps.payments.requestForInvoice({
      invoiceId: invoice.id,
      payerId: invoice.ownerId,
      amountKobo: invoice.amountKobo,
      description: `${PLAN_NAMES[invoice.plan]}, ${invoice.interval}`,
    });
    return this.deps.invoices.update(invoice.id, { paymentId: payment.id });
  }

  // Voids the unpaid invoice, if there is one, and cancels its payment so it can no longer be paid.
  async voidOpen(ownerId: string): Promise<void> {
    const open = await this.deps.invoices.openFor(ownerId);
    if (!open) return;
    await this.deps.invoices.update(open.id, { status: 'void' });
    await this.deps.payments.cancelOpenForInvoice(open.id);
  }

  // Credit for the unused part of the plan being replaced. Only a move up is allowed mid-period.
  private async creditFor(
    running: Subscription,
    plan: PaidPlan,
    interval: BillingInterval,
    now: Date,
  ): Promise<Kobo> {
    if (running.plan === plan && running.interval === interval) throw alreadyOnPlan();
    const higher = PLAN_RANK[plan] > PLAN_RANK[running.plan];
    const longer = plan === running.plan && interval === 'yearly';
    if (!higher && !longer) throw downgradeAtPeriodEnd();
    if (running.status !== 'active') return 0;
    const paid = await this.deps.invoices.paidFor(running.ownerId, running.currentPeriodEnd);
    return paid ? unusedCredit(paid.priceKobo, running.currentPeriodStart, running.currentPeriodEnd, now) : 0;
  }
}
