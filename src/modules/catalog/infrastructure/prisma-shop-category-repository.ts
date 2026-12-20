import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { ShopCategory as ShopCategoryRow } from '../../../generated/prisma/client.js';
import type { ShopCategory } from '../domain/catalog.js';
import type { NewShopCategory, ShopCategoryChanges, ShopCategoryRepository } from '../domain/repositories.js';

const ORDER = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

const toShopCategory = (row: ShopCategoryRow): ShopCategory => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  sortOrder: row.sortOrder,
  active: row.active,
});

export class PrismaShopCategoryRepository implements ShopCategoryRepository {
  constructor(private readonly db: Database) {}

  async list({ includeRetired }: { includeRetired: boolean }): Promise<ShopCategory[]> {
    const rows = await this.db.client.shopCategory.findMany({
      where: includeRetired ? {} : { active: true },
      orderBy: ORDER,
    });
    return rows.map(toShopCategory);
  }

  async create(category: NewShopCategory): Promise<ShopCategory> {
    return toShopCategory(await this.db.client.shopCategory.create({ data: { id: newId(), ...category } }));
  }

  async update(id: string, changes: ShopCategoryChanges): Promise<ShopCategory | null> {
    const { count } = await this.db.client.shopCategory.updateMany({ where: { id }, data: changes });
    if (count === 0) return null;
    return toShopCategory(await this.db.client.shopCategory.findUniqueOrThrow({ where: { id } }));
  }
}
