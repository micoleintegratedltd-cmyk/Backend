import type { Category, Service, ShopCategory } from './catalog.js';

export interface NewCategory {
  slug: string;
  name: string;
  description: string | null;
  sortOrder: number;
}

export interface CategoryChanges {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  active?: boolean;
  licenceRequired?: boolean;
  fieldCheckRequired?: boolean;
  imageKey?: string | null;
}

export interface NewService {
  categoryId: string;
  slug: string;
  name: string;
  sortOrder: number;
}

export interface ServiceChanges {
  name?: string;
  sortOrder?: number;
  active?: boolean;
}

export interface CatalogRepository {
  listCategories(options: { includeInactive: boolean }): Promise<Category[]>;
  findCategory(
    idOrSlug: { id: string } | { slug: string },
    includeInactive: boolean,
  ): Promise<Category | null>;
  findServices(ids: readonly string[]): Promise<Service[]>;
  createCategory(category: NewCategory): Promise<Category>;
  updateCategory(id: string, changes: CategoryChanges): Promise<Category | null>;
  createService(service: NewService): Promise<Service>;
  updateService(id: string, changes: ServiceChanges): Promise<Service | null>;
}

export interface NewShopCategory {
  slug: string;
  name: string;
  sortOrder: number;
}

export interface ShopCategoryChanges {
  name?: string;
  sortOrder?: number;
  active?: boolean;
}

export interface ShopCategoryRepository {
  list(options: { includeRetired: boolean }): Promise<ShopCategory[]>;
  create(category: NewShopCategory): Promise<ShopCategory>;
  update(id: string, changes: ShopCategoryChanges): Promise<ShopCategory | null>;
}
