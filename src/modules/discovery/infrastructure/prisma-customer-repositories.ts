import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type {
  RecentSearch,
  RecentSearchRepository,
  SavedProviderRepository,
} from '../domain/repositories.js';

export class PrismaSavedProviderRepository implements SavedProviderRepository {
  constructor(private readonly db: Database) {}

  async save(customerId: string, providerId: string): Promise<void> {
    await this.db.client.savedProvider.createMany({
      data: [{ customerId, providerId }],
      skipDuplicates: true,
    });
  }

  async remove(customerId: string, providerId: string): Promise<void> {
    await this.db.client.savedProvider.deleteMany({ where: { customerId, providerId } });
  }

  async list(customerId: string): Promise<string[]> {
    const rows = await this.db.client.savedProvider.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      select: { providerId: true },
    });
    return rows.map((row) => row.providerId);
  }

  async isSaved(customerId: string, providerId: string): Promise<boolean> {
    return (await this.db.client.savedProvider.count({ where: { customerId, providerId } })) > 0;
  }
}

export class PrismaRecentSearchRepository implements RecentSearchRepository {
  constructor(private readonly db: Database) {}

  // Saves a search and keeps only the newest `keep` entries. If the same search was made before, the older
  // one is dropped.
  async record(
    customerId: string,
    search: Omit<RecentSearch, 'id' | 'createdAt'>,
    keep: number,
  ): Promise<void> {
    await this.db.transaction(async () => {
      await this.db.client.recentSearch.deleteMany({ where: { customerId, ...search } });
      await this.db.client.recentSearch.create({ data: { id: newId(), customerId, ...search } });
      const stale = await this.db.client.recentSearch.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        skip: keep,
        select: { id: true },
      });
      if (stale.length > 0) {
        await this.db.client.recentSearch.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });
      }
    });
  }

  list(customerId: string, limit: number): Promise<RecentSearch[]> {
    return this.db.client.recentSearch.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, query: true, categoryId: true, area: true, createdAt: true },
    });
  }

  async clear(customerId: string): Promise<void> {
    await this.db.client.recentSearch.deleteMany({ where: { customerId } });
  }
}
