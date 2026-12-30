import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { CategoryGroup as CategoryGroupRow } from '../../../generated/prisma/client.js';
import type { CategoryGroup } from '../domain/catalog.js';
import type {
  CategoryGroupChanges,
  CategoryGroupRepository,
  NewCategoryGroup,
} from '../domain/repositories.js';

const ORDER = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

const toGroup = (row: CategoryGroupRow): CategoryGroup => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  sortOrder: row.sortOrder,
  active: row.active,
});

export class PrismaCategoryGroupRepository implements CategoryGroupRepository {
  constructor(private readonly db: Database) {}

  async list({ includeRetired }: { includeRetired: boolean }): Promise<CategoryGroup[]> {
    const rows = await this.db.client.categoryGroup.findMany({
      where: includeRetired ? {} : { active: true },
      orderBy: ORDER,
    });
    return rows.map(toGroup);
  }

  async find(id: string): Promise<CategoryGroup | null> {
    const row = await this.db.client.categoryGroup.findUnique({ where: { id } });
    return row ? toGroup(row) : null;
  }

  async create(group: NewCategoryGroup): Promise<CategoryGroup> {
    return toGroup(await this.db.client.categoryGroup.create({ data: { id: newId(), ...group } }));
  }

  async update(id: string, changes: CategoryGroupChanges): Promise<CategoryGroup | null> {
    const { count } = await this.db.client.categoryGroup.updateMany({ where: { id }, data: changes });
    if (count === 0) return null;
    return toGroup(await this.db.client.categoryGroup.findUniqueOrThrow({ where: { id } }));
  }
}
