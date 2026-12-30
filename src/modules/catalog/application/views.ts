import type { Uploads } from '../../../shared/storage/index.js';
import type { Category, CategoryGroup, Service, ShopCategory } from '../domain/catalog.js';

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

// The category's group as the apps show it. A retired group shows as none.
export const publicGroupOf = (groups: Map<string, CategoryGroup>, category: Category) => {
  const group = category.groupId ? groups.get(category.groupId) : undefined;
  return group?.active ? { id: group.id, slug: group.slug, name: group.name } : null;
};

export const toPublicGroup = (group: CategoryGroup) => ({ id: group.id, slug: group.slug, name: group.name });

export const toAdminGroup = (group: CategoryGroup) => ({
  ...toPublicGroup(group),
  sortOrder: group.sortOrder,
  active: group.active,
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

export const toAdminCategory = (category: Category, groups: Map<string, CategoryGroup>) => {
  const group = category.groupId ? groups.get(category.groupId) : undefined;
  return {
    ...toPublicCategory(category),
    group: group ? toAdminGroup(group) : null,
    sortOrder: category.sortOrder,
    active: category.active,
    licenceRequired: category.licenceRequired,
    fieldCheckRequired: category.fieldCheckRequired,
    services: category.services.map(toAdminService),
  };
};

export const toAdminShopCategory = (category: ShopCategory) => ({
  id: category.id,
  slug: category.slug,
  name: category.name,
  sortOrder: category.sortOrder,
  active: category.active,
});
