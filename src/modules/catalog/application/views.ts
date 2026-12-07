import type { Category, Service } from '../domain/catalog.js';

export const toPublicService = (service: Service) => ({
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
