import { DomainRuleError, ForbiddenError } from '../../../shared/kernel/index.js';

export const storeIncomplete = (missing: string[]) =>
  new DomainRuleError(
    'store_incomplete',
    'Finish your store details before you publish it.',
    missing.map((path) => ({ path, message: 'Required.' })),
  );

export const storeSuspended = () =>
  new ForbiddenError('store_suspended', 'Your store is suspended. Contact AskMico support.');

export const outsideNigeria = () =>
  new DomainRuleError('outside_nigeria', 'Your store must be in Nigeria.', [
    { path: 'basePoint', message: 'Pick a point in Nigeria.' },
  ]);
