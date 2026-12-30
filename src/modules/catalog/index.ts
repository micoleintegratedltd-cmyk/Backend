import type { RouteMount } from '../../container.js';
import type { Database } from '../../shared/database/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AuthGuards } from '../identity/index.js';
import { CatalogService } from './application/catalog-service.js';
import { CategoryGroupService } from './application/category-group-service.js';
import { ShopCategoryService } from './application/shop-category-service.js';
import { toPublicCategory } from './application/views.js';
import { PrismaCatalogRepository } from './infrastructure/prisma-catalog-repository.js';
import { PrismaCategoryGroupRepository } from './infrastructure/prisma-category-group-repository.js';
import { PrismaShopCategoryRepository } from './infrastructure/prisma-shop-category-repository.js';
import { adminCatalogRoutes, catalogRoutes } from './http/routes.js';

export {
  CATALOG_SEED,
  SHOP_CATEGORY_SEED,
  seedCatalog,
  seedShopCategories,
} from './infrastructure/catalog-seed.js';

export interface CatalogServiceRef {
  id: string;
  slug: string;
  name: string;
}

export interface CatalogCategoryRef {
  id: string;
  slug: string;
  name: string;
}

// Verification asks for a licence, or a field visit, in categories marked this way.
export interface CategoryChecks {
  licenceRequired: boolean;
  fieldCheckRequired: boolean;
}

// A section of the shop as other modules see it.
export interface ShopCategoryRef {
  slug: string;
  name: string;
}

export interface CatalogSelection {
  category: CatalogCategoryRef;
  services: CatalogServiceRef[];
}

// What other modules can ask the catalog for.
export interface CatalogApi {
  listCategories(): Promise<(CatalogCategoryRef & { services: CatalogServiceRef[] })[]>;
  getCategory(id: string): Promise<(CatalogCategoryRef & CategoryChecks) | null>;
  // Looks up services by id, retired ones included, in the order you asked. Ids we don't know are skipped.
  getServices(ids: readonly string[]): Promise<CatalogServiceRef[]>;
  // Fails with a 422 if the category is retired or a service isn't an active part of it.
  resolveSelection(categoryId: string, serviceIds: readonly string[]): Promise<CatalogSelection>;
  // Fails with a 422 if any of the categories is missing or retired.
  resolveCategories(categoryIds: readonly string[]): Promise<CatalogCategoryRef[]>;
  // The open shop categories, in display order.
  shopCategories(): Promise<ShopCategoryRef[]>;
  // Every shop category's name by slug, retired ones included.
  shopCategoryNames(): Promise<Map<string, string>>;
  // Fails with a 422 on the given field if any slug isn't an open shop category.
  checkShopCategories(slugs: readonly string[], field: string): Promise<void>;
}

export interface CatalogModule {
  routes: RouteMount[];
  api: CatalogApi;
}

export interface CatalogDependencies {
  db: Database;
  guards: AuthGuards;
  uploads: Uploads;
}

const ref = ({ id, slug, name }: CatalogCategoryRef | CatalogServiceRef) => ({ id, slug, name });

export function createCatalogModule({ db, guards, uploads }: CatalogDependencies): CatalogModule {
  const groups = new CategoryGroupService(new PrismaCategoryGroupRepository(db));
  const catalog = new CatalogService(db, new PrismaCatalogRepository(db), uploads, groups);
  const shopCategories = new ShopCategoryService(new PrismaShopCategoryRepository(db));

  const api: CatalogApi = {
    listCategories: async () => (await catalog.list()).map(toPublicCategory),
    getCategory: async (id) => {
      const category = await catalog.getById(id, true);
      return category
        ? {
            ...ref(category),
            licenceRequired: category.licenceRequired,
            fieldCheckRequired: category.fieldCheckRequired,
          }
        : null;
    },
    getServices: async (ids) => {
      const found = new Map((await catalog.findServices(ids)).map((service) => [service.id, service]));
      return ids.flatMap((id) => (found.has(id) ? [ref(found.get(id)!)] : []));
    },
    resolveSelection: async (categoryId, serviceIds) => {
      const selection = await catalog.resolveSelection(categoryId, serviceIds);
      return { category: ref(selection.category), services: selection.services.map(ref) };
    },
    resolveCategories: async (categoryIds) => catalog.resolveCategories(categoryIds),
    shopCategories: async () => (await shopCategories.list()).map(({ slug, name }) => ({ slug, name })),
    shopCategoryNames: () => shopCategories.nameMap(),
    checkShopCategories: (slugs, field) => shopCategories.check(slugs, field),
  };

  return {
    api,
    routes: [
      { path: '/catalog', router: catalogRoutes(catalog, groups, uploads) },
      {
        path: '/admin/catalog',
        router: adminCatalogRoutes(catalog, groups, shopCategories, guards, uploads),
      },
    ],
  };
}
