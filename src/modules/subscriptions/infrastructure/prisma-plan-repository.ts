import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, type Kobo } from '../../../shared/kernel/index.js';
import type { Plan as PlanRow } from '../../../generated/prisma/client.js';
import { DEFAULT_PLANS, PLAN_CODES, type Plan, type PlanCode } from '../domain/plan.js';
import type { PlanRepository } from '../domain/repositories.js';

const toPlan = (row: PlanRow): Plan => ({
  code: row.code,
  monthlyKobo: fromBigInt(row.monthlyKobo),
  yearlyDiscountPercent: row.yearlyDiscountPercent,
  updatedAt: row.updatedAt,
});

export class PrismaPlanRepository implements PlanRepository {
  constructor(private readonly db: Database) {}

  async list(): Promise<Plan[]> {
    const rows = await this.db.client.plan.findMany();
    const stored = new Map(rows.map((row) => [row.code, toPlan(row)]));
    return PLAN_CODES.map((code) => stored.get(code) ?? { ...DEFAULT_PLANS[code], updatedAt: null });
  }

  async find(code: PlanCode): Promise<Plan> {
    const row = await this.db.client.plan.findUnique({ where: { code } });
    return row ? toPlan(row) : { ...DEFAULT_PLANS[code], updatedAt: null };
  }

  async save(
    code: PlanCode,
    price: { monthlyKobo: Kobo; yearlyDiscountPercent: number },
    at: Date,
  ): Promise<Plan> {
    const data = {
      monthlyKobo: BigInt(price.monthlyKobo),
      yearlyDiscountPercent: price.yearlyDiscountPercent,
      updatedAt: at,
    };
    const row = await this.db.client.plan.upsert({
      where: { code },
      create: { code, ...data },
      update: data,
    });
    return toPlan(row);
  }
}
