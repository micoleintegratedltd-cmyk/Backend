import type { RouteMount } from '../../container.js';
import type { Database } from '../../shared/database/index.js';
import type { AuthGuards } from '../identity/index.js';
import { CatalogService } from './application/catalog-service.js';
import { toPublicCategory } from './application/views.js';
import { PrismaCatalogRepository } from './infrastructure/prisma-catalog-repository.js';
import { adminCatalogRoutes, catalogRoutes } from './http/routes.js';

export { CATALOG_SEED, seedCatalog } from './infrastructure/catalog-seed.js';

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
}

export interface CatalogModule {
  routes: RouteMount[];
  api: CatalogApi;
}

export interface CatalogDependencies {
  db: Database;
  guards: AuthGuards;
}

const ref = ({ id, slug, name }: CatalogCategoryRef | CatalogServiceRef) => ({ id, slug, name });

export function createCatalogModule({ db, guards }: CatalogDependencies): CatalogModule {
  const catalog = new CatalogService(db, new PrismaCatalogRepository(db));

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
  };

  return {
    api,
    routes: [
      { path: '/catalog', router: catalogRoutes(catalog) },
      { path: '/admin/catalog', router: adminCatalogRoutes(catalog, guards) },
    ],
  };
}
