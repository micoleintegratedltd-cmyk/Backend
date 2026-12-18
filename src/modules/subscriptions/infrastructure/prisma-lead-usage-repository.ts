import type { Database } from '../../../shared/database/index.js';
import type { LeadUsageRepository } from '../domain/repositories.js';

export class PrismaLeadUsageRepository implements LeadUsageRepository {
  constructor(private readonly db: Database) {}

  // One statement adds the lead and returns the count, so the row lock makes two leads at once queue up.
  async add(ownerId: string, month: string): Promise<number> {
    const [row] = await this.db.client.$queryRaw<{ count: number }[]>`
      INSERT INTO subscriptions.lead_usage (owner_id, month, count)
      VALUES (${ownerId}::uuid, ${month}, 1)
      ON CONFLICT (owner_id, month) DO UPDATE SET count = subscriptions.lead_usage.count + 1
      RETURNING count`;
    return row!.count;
  }

  async used(ownerId: string, month: string): Promise<number> {
    const row = await this.db.client.leadUsage.findUnique({ where: { ownerId_month: { ownerId, month } } });
    return row?.count ?? 0;
  }
}
