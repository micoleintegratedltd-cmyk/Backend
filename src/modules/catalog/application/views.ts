import type { Uploads } from '../../../shared/storage/index.js';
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

// The category with a signed link to its picture, or null when it has none. Links last an hour.
export const withImage = async <T extends object>(uploads: Uploads, category: Category, view: T) => ({
  ...view,
  imageUrl: category.imageKey ? await uploads.downloadUrl(category.imageKey) : null,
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
