import { DomainRuleError } from '../../../shared/kernel/index.js';
import { MAX_ADDRESSES } from './address.js';
import { MIN_CUSTOMER_AGE } from './profile.js';

export const tooManyAddresses = () =>
  new DomainRuleError(
    'address_limit',
    `You can save up to ${MAX_ADDRESSES} addresses. Remove one to add another.`,
  );

export const tooYoung = () =>
  new DomainRuleError('too_young', `You need to be at least ${MIN_CUSTOMER_AGE} to use AskMico.`, [
    { path: 'dateOfBirth', message: `Must be at least ${MIN_CUSTOMER_AGE} years ago.` },
  ]);

export const outsideNigeria = () =>
  new DomainRuleError('location_unsupported', 'AskMico is only available in Nigeria for now.', [
    { path: 'coordinates', message: 'Pick a point in Nigeria.' },
  ]);
