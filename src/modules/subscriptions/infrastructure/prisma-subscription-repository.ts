import type { Database } from '../../../shared/database/index.js';
import type { Subscription as SubscriptionRow } from '../../../generated/prisma/client.js';
import type { PaidPlan } from '../domain/plan.js';
import type { SubscriptionRepository } from '../domain/repositories.js';
import type { Subscription, SubscriptionStatus } from '../domain/subscription.js';

// Only paid plans are ever stored; a business on Free has no row.
const paidPlan = (row: { ownerId: string; plan: string }): PaidPlan => {
  if (row.plan === 'premium' || row.plan === 'plus') return row.plan;
  throw new Error(`Subscription for ${row.ownerId} is stored on the free plan.`);
};

const toSubscription = (row: SubscriptionRow): Subscription => ({
  ownerId: row.ownerId,
  plan: paidPlan(row),
  interval: row.interval,
  status: row.status,
  currentPeriodStart: row.currentPeriodStart,
  currentPeriodEnd: row.currentPeriodEnd,
  cancelAtPeriodEnd: row.cancelAtPeriodEnd,
  graceEndsAt: row.graceEndsAt,
  accountManagerId: row.accountManagerId,
  createdAt: row.createdAt,
});

export class PrismaSubscriptionRepository implements SubscriptionRepository {
  constructor(private readonly db: Database) {}

  async find(ownerId: string): Promise<Subscription | null> {
    const row = await this.db.client.subscription.findUnique({ where: { ownerId } });
    return row ? toSubscription(row) : null;
  }

  // A transaction lock on the owner, not the row, so a business with no row yet is held too.
  async lock(ownerId: string): Promise<Subscription | null> {
    await this.db.client.$queryRaw`
      SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${ownerId}, 7))) AS held`;
    return this.find(ownerId);
  }

  async save(subscription: Subscription): Promise<Subscription> {
    const { ownerId, createdAt, ...rest } = subscription;
    const row = await this.db.client.subscription.upsert({
      where: { ownerId },
      create: { ownerId, createdAt, ...rest },
      update: rest,
    });
    return toSubscription(row);
  }

  async list(filter: { status?: SubscriptionStatus; limit: number }): Promise<Subscription[]> {
    const rows = await this.db.client.subscription.findMany({
      where: { status: filter.status },
      orderBy: [{ currentPeriodEnd: 'asc' }, { ownerId: 'asc' }],
      take: filter.limit,
    });
    return rows.map(toSubscription);
  }

  // Leaves out businesses that already owe an invoice, so they don't crowd out the ones still waiting for one.
  async renewingBefore(before: Date, limit: number): Promise<Subscription[]> {
    const due = await this.db.client.$queryRaw<{ owner_id: string }[]>`
      SELECT s.owner_id FROM subscriptions.subscriptions s
      WHERE s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end <= ${before}
        AND NOT EXISTS (
          SELECT 1 FROM subscriptions.invoices i WHERE i.owner_id = s.owner_id AND i.status = 'open'
        )
      ORDER BY s.current_period_end
      LIMIT ${limit}`;
    if (due.length === 0) return [];
    const rows = await this.db.client.subscription.findMany({
      where: { ownerId: { in: due.map((row) => row.owner_id) } },
      orderBy: { currentPeriodEnd: 'asc' },
    });
    return rows.map(toSubscription);
  }

  async periodEnded(now: Date, limit: number): Promise<Subscription[]> {
    const rows = await this.db.client.subscription.findMany({
      where: { status: 'active', currentPeriodEnd: { lte: now } },
      orderBy: { currentPeriodEnd: 'asc' },
      take: limit,
    });
    return rows.map(toSubscription);
  }

  async graceOver(now: Date, limit: number): Promise<Subscription[]> {
    const rows = await this.db.client.subscription.findMany({
      where: { status: 'grace', graceEndsAt: { lte: now } },
      orderBy: { graceEndsAt: 'asc' },
      take: limit,
    });
    return rows.map(toSubscription);
  }
}
