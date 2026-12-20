import type { Category, Service, ShopCategory } from '../domain/catalog.js';

const toPublicService = (service: Service) => ({
  id: service.id,
  slug: service.slug,
  name: service.name,
});

export const toPublicCategory = (category: Category) => ({
  id: category.id,
  slug: category.slug,
  name: category.name,
  description: category.description,
  services: category.services.map(toPublicService),
});

export const toAdminService = (service: Service) => ({
  ...toPublicService(service),
  sortOrder: service.sortOrder,
  active: service.active,
});

export const toAdminCategory = (category: Category) => ({
  ...toPublicCategory(category),
  sortOrder: category.sortOrder,
  active: category.active,
  services: category.services.map(toAdminService),
});

export const toAdminShopCategory = (category: ShopCategory) => ({
  id: category.id,
  slug: category.slug,
  name: category.name,
  sortOrder: category.sortOrder,
  active: category.active,
});
