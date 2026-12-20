import { isUniqueViolation } from '../../../shared/database/index.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import { slugify, type ShopCategory } from '../domain/catalog.js';
import { shopCategoriesUnavailable, shopCategoryTaken } from '../domain/errors.js';
import type { ShopCategoryChanges, ShopCategoryRepository } from '../domain/repositories.js';

// The sections of the shop: what customers browse by, and what vendors file their store and products under.
export class ShopCategoryService {
  // Names are read for every product card on a page; cards built at the same time share one lookup.
  private pendingNames: Promise<Map<string, string>> | null = null;

  constructor(private readonly repo: ShopCategoryRepository) {}

  list(includeRetired = false): Promise<ShopCategory[]> {
    return this.repo.list({ includeRetired });
  }

  // Every category's name by slug, retired ones included, so older stores and products still show theirs.
  nameMap(): Promise<Map<string, string>> {
    this.pendingNames ??= this.repo
      .list({ includeRetired: true })
      .then((list) => new Map(list.map((category) => [category.slug, category.name])))
      .finally(() => {
        this.pendingNames = null;
      });
    return this.pendingNames;
  }

  // Fails with a 422 naming the field if any slug isn't an open category.
  async check(slugs: readonly string[], field: string): Promise<void> {
    if (slugs.length === 0) return;
    const open = new Set((await this.repo.list({ includeRetired: false })).map((c) => c.slug));
    const missing = [...new Set(slugs)].filter((slug) => !open.has(slug));
    if (missing.length > 0) throw shopCategoriesUnavailable(field, missing);
  }

  async create(input: { name: string; sortOrder?: number }): Promise<ShopCategory> {
    const sortOrder = input.sortOrder ?? (await this.repo.list({ includeRetired: true })).length;
    try {
      return await this.repo.create({ slug: slugify(input.name), name: input.name, sortOrder });
    } catch (error) {
      if (isUniqueViolation(error)) throw shopCategoryTaken();
      throw error;
    }
  }

  async update(id: string, changes: ShopCategoryChanges): Promise<ShopCategory> {
    const category = await this.repo.update(id, changes);
    if (!category) throw new NotFoundError('Shop category');
    return category;
  }
}
