import { ConflictError, DomainRuleError } from '../../../shared/kernel/index.js';
import { MAX_PORTFOLIO_PHOTOS } from './profile.js';

export const categoryRequired = () =>
  new DomainRuleError('category_required', 'Pick your main trade before choosing specialties.', [
    { path: 'categoryId', message: 'Required when choosing specialties.' },
  ]);

export const outsideNigeria = () =>
  new DomainRuleError('location_unsupported', 'AskMico is only available in Nigeria for now.', [
    { path: 'basePoint', message: 'Pick a point in Nigeria.' },
  ]);

export const portfolioFull = () =>
  new DomainRuleError(
    'portfolio_full',
    `You can show up to ${MAX_PORTFOLIO_PHOTOS} photos. Remove one to add another.`,
  );

export const applicationLocked = () =>
  new ConflictError(
    'application_locked',
    'Your verification details are locked while your application is under review or approved. Contact support to change them.',
  );
