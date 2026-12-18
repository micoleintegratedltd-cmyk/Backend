import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Clock, Kobo } from '../../../shared/kernel/index.js';
import type { PaidPlan, Plan } from '../domain/plan.js';
import type { PlanRepository } from '../domain/repositories.js';

// The price list, and admin changing it. A change applies to invoices raised after it; unpaid invoices keep
// the price they were raised at.
export class PlanService {
  constructor(
    private readonly deps: { db: Database; plans: PlanRepository; decisions: DecisionLog; clock: Clock },
  ) {}

  list(): Promise<Plan[]> {
    return this.deps.plans.list();
  }

  async setPrice(
    adminId: string,
    code: PaidPlan,
    price: { monthlyKobo: Kobo; yearlyDiscountPercent: number },
  ): Promise<Plan> {
    const { db, plans, decisions, clock } = this.deps;
    return db.transaction(async () => {
      const before = await plans.find(code);
      const saved = await plans.save(code, price, clock.now());
      await decisions.record({
        adminId,
        action: 'subscriptions.price_changed',
        subjectType: 'plan',
        subjectId: adminId,
        details: {
          plan: code,
          fromMonthlyKobo: before.monthlyKobo,
          toMonthlyKobo: saved.monthlyKobo,
          fromYearlyDiscountPercent: before.yearlyDiscountPercent,
          toYearlyDiscountPercent: saved.yearlyDiscountPercent,
        },
      });
      return saved;
    });
  }
}
