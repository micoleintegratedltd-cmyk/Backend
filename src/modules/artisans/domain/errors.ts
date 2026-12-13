import { ConflictError, DomainRuleError, ServiceUnavailableError } from '../../../shared/kernel/index.js';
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

export const tooYoung = () =>
  new DomainRuleError('too_young', 'You need to be at least 18 to work on AskMico.', [
    { path: 'dateOfBirth', message: 'Must be at least 18 years ago.' },
  ]);

export const verificationIncomplete = (missing: string[]) =>
  new DomainRuleError(
    'verification_incomplete',
    'Add your personal details before the identity check.',
    missing.map((path) => ({ path, message: 'Required.' })),
  );

export const kycInProgress = () =>
  new ConflictError('kyc_in_progress', 'Your identity check is still running. We will update you shortly.');

export const kycSwitchedOff = () =>
  new ServiceUnavailableError(
    'kyc_switched_off',
    'Identity checks are switched off for now. You can submit your application without one.',
  );

export const kycAlreadyPassed = () =>
  new ConflictError('kyc_passed', 'Your identity has already been verified.');

export const invalidSelfie = (message: string) => new DomainRuleError('selfie_invalid', message);

export const verifiedDetailsLocked = () =>
  new ConflictError(
    'verified_details_locked',
    'Your name and date of birth were checked against your NIN. Contact support to change them.',
  );

export const tooManyCertificates = () =>
  new DomainRuleError('certificate_limit', 'You can upload up to 5 certificates. Remove one to add another.');

export const applicationIncomplete = (missing: string[]) =>
  new DomainRuleError(
    'application_incomplete',
    'Finish every section before you submit.',
    missing.map((path) => ({ path, message: 'Required.' })),
  );

export const notAwaitingReview = () =>
  new ConflictError('not_awaiting_review', 'This application is not waiting for a review.');

export const kycNotPassed = () =>
  new DomainRuleError(
    'kyc_not_passed',
    'The identity check has not passed, so this application cannot be approved.',
  );
