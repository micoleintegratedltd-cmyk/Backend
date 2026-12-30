import { isUniqueViolation, type Database } from '../../../shared/database/index.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import { slugify, type Category, type Service } from '../domain/catalog.js';
import {
  categorySlugTaken,
  categoryUnavailable,
  serviceSlugTaken,
  servicesUnavailable,
} from '../domain/errors.js';
import type { CatalogRepository, CategoryChanges, ServiceChanges } from '../domain/repositories.js';
import type { CategoryGroupService } from './category-group-service.js';

export interface CategoryInput {
  name: string;
  description?: string | null;
  groupId?: string | null;
  sortOrder?: number;
  licenceRequired?: boolean;
  fieldCheckRequired?: boolean;
}

export interface ServiceInput {
  name: string;
  sortOrder?: number;
}

// A category along with the services the caller picked from it.
export interface ServiceSelection {
  category: Category;
  services: Service[];
}

// Category pictures for the apps and the landing page.
export const CATEGORY_IMAGE: UploadKind = {
  prefix: 'catalog/categories',
  maxBytes: 5 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'image/webp'],
};

// Reads and manages the list of categories and services.
export class CatalogService {
  constructor(
    private readonly db: Database,
    private readonly repo: CatalogRepository,
    private readonly uploads: Uploads,
    private readonly groups: CategoryGroupService,
  ) {}

  list(includeInactive = false): Promise<Category[]> {
    return this.repo.listCategories({ includeInactive });
  }

  async getBySlug(slug: string): Promise<Category> {
    const category = await this.repo.findCategory({ slug }, false);
    if (!category) throw new NotFoundError('Category');
    return category;
  }

  async getById(id: string, includeInactive = false): Promise<Category | null> {
    return this.repo.findCategory({ id }, includeInactive);
  }

  // Makes sure a category and its services are active and actually belong together. Used when an artisan
  // picks their trade.
  async resolveSelection(categoryId: string, serviceIds: readonly string[]): Promise<ServiceSelection> {
    const category = await this.repo.findCategory({ id: categoryId }, false);
    if (!category) throw categoryUnavailable();
    const unique = [...new Set(serviceIds)];
    const active = new Map(category.services.map((service) => [service.id, service]));
    const missing = unique.filter((id) => !active.has(id));
    if (missing.length > 0) throw servicesUnavailable(missing);
    return { category, services: unique.map((id) => active.get(id)!) };
  }

  // Makes sure every category is still active. Used for a customer's service preferences.
  async resolveCategories(categoryIds: readonly string[]): Promise<Pick<Category, 'id' | 'slug' | 'name'>[]> {
    const unique = [...new Set(categoryIds)];
    if (unique.length === 0) return [];
    const active = new Map(
      (await this.repo.listCategories({ includeInactive: false })).map((c) => [c.id, c]),
    );
    const missing = unique.filter((id) => !active.has(id));
    if (missing.length > 0) throw categoryUnavailable();
    return unique.map((id) => {
      const { slug, name } = active.get(id)!;
      return { id, slug, name };
    });
  }

  findServices(ids: readonly string[]): Promise<Service[]> {
    return this.repo.findServices(ids);
  }

  async createCategory(input: CategoryInput): Promise<Category> {
    await this.groups.check(input.groupId);
    try {
      return await this.repo.createCategory({
        slug: slugify(input.name),
        name: input.name,
        description: input.description ?? null,
        groupId: input.groupId ?? null,
        sortOrder: input.sortOrder ?? 0,
        licenceRequired: input.licenceRequired ?? false,
        fieldCheckRequired: input.fieldCheckRequired ?? false,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw categorySlugTaken();
      throw error;
    }
  }

  async updateCategory(id: string, changes: CategoryChanges): Promise<Category> {
    await this.groups.check(changes.groupId);
    const category = await this.repo.updateCategory(id, changes);
    if (!category) throw new NotFoundError('Category');
    return category;
  }

  async addService(categoryId: string, input: ServiceInput): Promise<Service> {
    return this.db.transaction(async () => {
      const category = await this.repo.findCategory({ id: categoryId }, true);
      if (!category) throw new NotFoundError('Category');
      try {
        return await this.repo.createService({
          categoryId,
          slug: slugify(input.name),
          name: input.name,
          sortOrder: input.sortOrder ?? category.services.length,
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw serviceSlugTaken();
        throw error;
      }
    });
  }

  beginImageUpload(adminId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.uploads.begin(CATEGORY_IMAGE, adminId, file);
  }

  // Puts an uploaded picture on the category, or takes it off with null. The old picture is deleted.
  async setImage(adminId: string, id: string, key: string | null): Promise<Category> {
    const current = await this.getById(id, true);
    if (!current) throw new NotFoundError('Category');
    const image = key ? await this.uploads.confirm(CATEGORY_IMAGE, adminId, key) : null;
    const updated = await this.updateCategory(id, { imageKey: image?.key ?? null });
    if (current.imageKey && current.imageKey !== updated.imageKey)
      await this.uploads.discard(current.imageKey);
    return updated;
  }

  async updateService(id: string, changes: ServiceChanges): Promise<Service> {
    const service = await this.repo.updateService(id, changes);
    if (!service) throw new NotFoundError('Service');
    return service;
  }
}
