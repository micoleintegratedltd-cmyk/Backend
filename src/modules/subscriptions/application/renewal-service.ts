import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import { addPeriod, GRACE_DAYS, priceFor, RENEWAL_NOTICE_DAYS } from '../domain/plan.js';
import type { InvoiceRepository, PlanRepository, SubscriptionRepository } from '../domain/repositories.js';
import type { Subscription } from '../domain/subscription.js';
import type { BillingService } from './billing-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 50;

export interface RenewalServiceDeps {
  db: Database;
  plans: PlanRepository;
  subscriptions: SubscriptionRepository;
  invoices: InvoiceRepository;
  businesses: BusinessesApi;
  billing: BillingService;
  events: EventBus;
  clock: Clock;
  logger: Logger;
}

// Runs on a timer. Payaza has no saved cards, so each period the business gets a payment link a week before
// the period ends. If it isn't paid by then the plan keeps working for a 7-day grace period, then goes back
// to Free.
export class RenewalService {
  constructor(private readonly deps: RenewalServiceDeps) {}

  async sweep(): Promise<void> {
    const { subscriptions, clock } = this.deps;
    const now = clock.now();
    const soon = new Date(now.getTime() + RENEWAL_NOTICE_DAYS * DAY_MS);
    for (const due of await subscriptions.renewingBefore(soon, BATCH)) {
      await this.quietly(due, () => this.raiseRenewal(due.ownerId));
    }
    for (const ended of await subscriptions.periodEnded(now, BATCH)) {
      await this.quietly(ended, () => this.endPeriod(ended.ownerId));
    }
    for (const over of await subscriptions.graceOver(now, BATCH)) {
      await this.quietly(over, () => this.lapse(over.ownerId));
    }
  }

  private async raiseRenewal(ownerId: string): Promise<void> {
    const { db, plans, subscriptions, invoices, billing, events, clock } = this.deps;
    const invoice = await db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      if (current?.status !== 'active' || current.cancelAtPeriodEnd) return null;
      if (await invoices.openFor(ownerId)) return null;
      const price = priceFor(await plans.find(current.plan), current.interval);
      const raised = await invoices.create({
        ownerId,
        plan: current.plan,
        interval: current.interval,
        kind: 'renewal',
        priceKobo: price,
        creditKobo: 0,
        amountKobo: price,
        periodStart: current.currentPeriodEnd,
        periodEnd: addPeriod(current.currentPeriodEnd, current.interval),
        dueAt: current.currentPeriodEnd,
        createdAt: clock.now(),
      });
      return billing.requestPayment(raised);
    });
    if (!invoice) return;
    await events.publish('subscriptions.activity', {
      ownerId,
      type: 'renewal_due',
      plan: invoice.plan,
      paymentId: invoice.paymentId,
      amountKobo: invoice.amountKobo,
      at: invoice.dueAt,
    });
  }

  // The period ran out. A cancelled plan ends; an unpaid one goes into its grace period.
  private async endPeriod(ownerId: string): Promise<void> {
    const { db, subscriptions, clock } = this.deps;
    const result = await db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      if (current?.status !== 'active' || current.currentPeriodEnd > clock.now()) return null;
      if (current.cancelAtPeriodEnd) return { saved: await this.end(current), lapsed: true };
      const graceEndsAt = new Date(current.currentPeriodEnd.getTime() + GRACE_DAYS * DAY_MS);
      return { saved: await subscriptions.save({ ...current, status: 'grace', graceEndsAt }), lapsed: false };
    });
    if (!result) return;
    await this.deps.events.publish('subscriptions.activity', {
      ownerId,
      type: result.lapsed ? 'lapsed' : 'grace_started',
      plan: result.saved.plan,
      at: result.saved.graceEndsAt,
    });
  }

  private async lapse(ownerId: string): Promise<void> {
    const { db, subscriptions, clock } = this.deps;
    const saved = await db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      if (current?.status !== 'grace' || !current.graceEndsAt || current.graceEndsAt > clock.now())
        return null;
      return this.end(current);
    });
    if (!saved) return;
    await this.deps.events.publish('subscriptions.activity', { ownerId, type: 'lapsed', plan: saved.plan });
  }

  // Back to Free: the unpaid invoice can no longer be paid and the business loses its premium place.
  private async end(current: Subscription): Promise<Subscription> {
    await this.deps.billing.voidOpen(current.ownerId);
    await this.deps.businesses.setPlan(current.ownerId, 'free');
    return this.deps.subscriptions.save({
      ...current,
      status: 'ended',
      graceEndsAt: null,
      accountManagerId: null,
    });
  }

  private async quietly(subscription: Subscription, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.deps.logger.error({ err, ownerId: subscription.ownerId }, 'subscription renewal step failed');
    }
  }
}
