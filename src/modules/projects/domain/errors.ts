import { ConflictError, DomainRuleError, ForbiddenError } from '../../../shared/kernel/index.js';
import { MAX_ATTACHMENTS } from './project.js';

export const setupIncomplete = () =>
  new ForbiddenError(
    'setup_incomplete',
    'Add your location and verify your phone before you post a project. It takes about 2 minutes.',
  );

export const addressRequired = () =>
  new DomainRuleError('address_required', 'Add the address where the work is needed.', [
    { path: 'addressId', message: 'Pick one of your saved addresses.' },
  ]);

export const providerUnavailable = () =>
  new DomainRuleError('provider_unavailable', 'This artisan is not taking requests right now.', [
    { path: 'providerId', message: 'Pick another artisan.' },
  ]);

export const tooManyAttachments = () =>
  new DomainRuleError('attachment_limit', `You can add up to ${MAX_ATTACHMENTS} files.`);

export const projectNotOpen = () =>
  new ConflictError('project_not_open', 'This project is no longer taking new providers.');

export const rematchNotAllowed = () =>
  new ConflictError(
    'rematch_not_allowed',
    'Only posted projects that are still open can go to new providers.',
  );

export const requestClosed = () =>
  new ConflictError('request_closed', 'This request has already been answered or closed.');
