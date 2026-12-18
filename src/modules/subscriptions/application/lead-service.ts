import type { Clock } from '../../../shared/kernel/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import { leadLimitReached } from '../domain/errors.js';
import { PLAN_FEATURES } from '../domain/plan.js';
import type { LeadUsageRepository, SubscriptionRepository } from '../domain/repositories.js';
import { effectivePlan, leadMonth } from '../domain/subscription.js';

export interface LeadUsage {
  month: string;
  used: number;
  // Null means no limit.
  limit: number | null;
}

// Counts the leads a business takes each month and stops a business on Free at its limit. Artisans have
// no plans, so they are never limited.
export class LeadService {
  constructor(
    private readonly deps: {
      businesses: BusinessesApi;
      subscriptions: SubscriptionRepository;
      usage: LeadUsageRepository;
      clock: Clock;
    },
  ) {}

  // Called inside the transaction that opens the job, so a refused lead leaves nothing behind.
  async take(providerId: string): Promise<void> {
    const { businesses, subscriptions, usage, clock } = this.deps;
    if (!(await businesses.planSubject(providerId))) return;
    const limit = PLAN_FEATURES[effectivePlan(await subscriptions.find(providerId))].leadsPerMonth;
    if (limit === null) return;
    const used = await usage.add(providerId, leadMonth(clock.now()));
    if (used > limit) throw leadLimitReached();
  }

  async usage(ownerId: string): Promise<LeadUsage> {
    const month = leadMonth(this.deps.clock.now());
    const [used, subscription] = await Promise.all([
      this.deps.usage.used(ownerId, month),
      this.deps.subscriptions.find(ownerId),
    ]);
    return { month, used, limit: PLAN_FEATURES[effectivePlan(subscription)].leadsPerMonth };
  }
}
