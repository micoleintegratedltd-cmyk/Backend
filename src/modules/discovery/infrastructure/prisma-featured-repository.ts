import type { Database } from '../../../shared/database/index.js';

// The providers admin picked for the landing page, in rank order.
export class PrismaFeaturedRepository {
  constructor(private readonly db: Database) {}

  async list(): Promise<string[]> {
    const rows = await this.db.client.featuredProvider.findMany({ orderBy: { rank: 'asc' } });
    return rows.map((row) => row.providerId);
  }

  // Replaces the whole list, so the order admin sends is the order shown.
  async replace(providerIds: string[], adminId: string, at: Date): Promise<void> {
    await this.db.client.featuredProvider.deleteMany();
    await this.db.client.featuredProvider.createMany({
      data: providerIds.map((providerId, rank) => ({ providerId, rank, addedBy: adminId, createdAt: at })),
    });
  }
}
