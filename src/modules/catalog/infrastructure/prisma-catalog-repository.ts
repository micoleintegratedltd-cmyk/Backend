import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Category, Service } from '../domain/catalog.js';
import type {
  CatalogRepository,
  CategoryChanges,
  NewCategory,
  NewService,
  ServiceChanges,
} from '../domain/repositories.js';

const ORDER = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

const serviceInclude = (includeInactive: boolean) => ({
  services: { where: includeInactive ? {} : { active: true }, orderBy: ORDER },
});

type ServiceRow = Service & { createdAt: Date; updatedAt: Date };

const toService = (row: ServiceRow): Service => ({
  id: row.id,
  categoryId: row.categoryId,
  slug: row.slug,
  name: row.name,
  sortOrder: row.sortOrder,
  active: row.active,
});

const toCategory = (
  row: Omit<Category, 'services'> & { services: ServiceRow[]; createdAt: Date; updatedAt: Date },
): Category => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  description: row.description,
  groupId: row.groupId,
  sortOrder: row.sortOrder,
  active: row.active,
  licenceRequired: row.licenceRequired,
  fieldCheckRequired: row.fieldCheckRequired,
  imageKey: row.imageKey,
  services: row.services.map(toService),
});

export class PrismaCatalogRepository implements CatalogRepository {
  constructor(private readonly db: Database) {}

  async listCategories({ includeInactive }: { includeInactive: boolean }): Promise<Category[]> {
    const rows = await this.db.client.category.findMany({
      where: includeInactive ? {} : { active: true },
      include: serviceInclude(includeInactive),
      orderBy: ORDER,
    });
    return rows.map(toCategory);
  }

  async findCategory(
    key: { id: string } | { slug: string },
    includeInactive: boolean,
  ): Promise<Category | null> {
    const row = await this.db.client.category.findFirst({
      where: { ...key, ...(includeInactive ? {} : { active: true }) },
      include: serviceInclude(includeInactive),
    });
    return row ? toCategory(row) : null;
  }

  async findServices(ids: readonly string[]): Promise<Service[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.client.service.findMany({ where: { id: { in: [...ids] } }, orderBy: ORDER });
    return rows.map(toService);
  }

  async createCategory(category: NewCategory): Promise<Category> {
    const row = await this.db.client.category.create({
      data: { id: newId(), ...category },
      include: serviceInclude(true),
    });
    return toCategory(row);
  }

  async updateCategory(id: string, changes: CategoryChanges): Promise<Category | null> {
    const { count } = await this.db.client.category.updateMany({ where: { id }, data: changes });
    return count === 0 ? null : this.findCategory({ id }, true);
  }

  async createService(service: NewService): Promise<Service> {
    return toService(await this.db.client.service.create({ data: { id: newId(), ...service } }));
  }

  async updateService(id: string, changes: ServiceChanges): Promise<Service | null> {
    const { count } = await this.db.client.service.updateMany({ where: { id }, data: changes });
    if (count === 0) return null;
    const row = await this.db.client.service.findUniqueOrThrow({ where: { id } });
    return toService(row);
  }
}
