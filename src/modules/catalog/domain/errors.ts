import { ConflictError, DomainRuleError } from '../../../shared/kernel/index.js';

export const categorySlugTaken = () =>
  new ConflictError('category_exists', 'A category with this name already exists.');

export const serviceSlugTaken = () =>
  new ConflictError('service_exists', 'This category already has a service with this name.');

export const categoryUnavailable = () =>
  new DomainRuleError('category_unavailable', 'This category is not available. Pick another one.');

export const servicesUnavailable = (ids: string[]) =>
  new DomainRuleError(
    'services_unavailable',
    'Some of the services you picked are not available in this category.',
    ids.map((id) => ({ path: 'serviceIds', message: `${id} is not an active service of this category.` })),
  );

export const groupTaken = () =>
  new ConflictError('category_group_exists', 'A category group with this name already exists.');

export const groupUnavailable = () =>
  new DomainRuleError(
    'category_group_unavailable',
    'This category group is not available. Pick another one.',
    [{ path: 'groupId', message: 'Pick an open category group.' }],
  );

export const shopCategoryTaken = () =>
  new ConflictError('shop_category_exists', 'A shop category with this name already exists.');

export const shopCategoriesUnavailable = (field: string, slugs: string[]) =>
  new DomainRuleError(
    'shop_category_unavailable',
    'This shop category is not available. Pick another one.',
    slugs.map((slug) => ({ path: field, message: `${slug} is not an open shop category.` })),
  );
