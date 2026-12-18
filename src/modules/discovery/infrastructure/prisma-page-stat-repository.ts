import type { Database } from '../../../shared/database/index.js';
import type { PageStatRepository, PageStatTotals } from '../domain/repositories.js';

const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

// Counts page views and search appearances per provider per day.
export class PrismaPageStatRepository implements PageStatRepository {
  constructor(private readonly db: Database) {}

  async addView(providerId: string, day: string): Promise<void> {
    await this.db.client.providerPageStat.upsert({
      where: { providerId_day: { providerId, day: asDate(day) } },
      create: { providerId, day: asDate(day), views: 1 },
      update: { views: { increment: 1 } },
    });
  }

  async addAppearances(providerIds: string[], day: string): Promise<void> {
    if (providerIds.length === 0) return;
    // One statement for the whole results page. Prisma has no batch upsert with an increment.
    await this.db.client.$executeRaw`
      INSERT INTO discovery.provider_page_stats (provider_id, day, appearances)
      SELECT id, ${day}::date, 1 FROM unnest(${providerIds}::uuid[]) AS id
      ON CONFLICT (provider_id, day)
      DO UPDATE SET appearances = discovery.provider_page_stats.appearances + 1`;
  }

  async totals(providerId: string, fromDay: string, toDay: string): Promise<PageStatTotals> {
    const sums = await this.db.client.providerPageStat.aggregate({
      where: { providerId, day: { gte: asDate(fromDay), lte: asDate(toDay) } },
      _sum: { views: true, appearances: true },
    });
    return { views: sums._sum.views ?? 0, appearances: sums._sum.appearances ?? 0 };
  }
}
