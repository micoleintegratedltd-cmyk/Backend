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
