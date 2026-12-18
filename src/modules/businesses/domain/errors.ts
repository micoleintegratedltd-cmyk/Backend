import { ConflictError, DomainRuleError } from '../../../shared/kernel/index.js';
import { MAX_PORTFOLIO_PHOTOS } from './business.js';
import { MAX_OFFERING_PHOTOS, MAX_OFFERINGS } from './offering.js';

const required = (missing: string[]) => missing.map((path) => ({ path, message: 'Required.' }));

export const outsideNigeria = () =>
  new DomainRuleError('location_unsupported', 'AskMico is only available in Nigeria for now.', [
    { path: 'basePoint', message: 'Pick a point in Nigeria.' },
  ]);

export const portfolioFull = () =>
  new DomainRuleError(
    'portfolio_full',
    `You can show up to ${MAX_PORTFOLIO_PHOTOS} photos. Remove one to add another.`,
  );

export const offeringPhotosFull = () =>
  new DomainRuleError(
    'service_photos_full',
    `A service can have up to ${MAX_OFFERING_PHOTOS} photos. Remove one to add another.`,
  );

export const tooManyOfferings = () =>
  new DomainRuleError('service_limit', `You can list up to ${MAX_OFFERINGS} services.`);

export const offeringIncomplete = (missing: string[]) =>
  new DomainRuleError('service_incomplete', 'Finish this service before you publish it.', required(missing));

export const offeringRejected = () =>
  new ConflictError(
    'service_rejected',
    'AskMico rejected this service, so it cannot be published again. Contact support if you think this is wrong.',
  );

export const pageIncomplete = (missing: string[]) =>
  new DomainRuleError(
    'page_incomplete',
    'Finish your business details, at least one service and your locations before you publish.',
    required(missing),
  );

export const businessSuspended = () =>
  new ConflictError('business_suspended', 'Your business page is suspended. Contact AskMico support.');

export const notReviewable = () =>
  new ConflictError('not_reviewable', 'Only live services can be returned or rejected.');
