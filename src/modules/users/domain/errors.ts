import { ConflictError, ForbiddenError } from '../../../shared/kernel/index.js';

export const notOnYourself = () =>
  new ForbiddenError('not_on_yourself', 'Ask another admin to change your own account.');

export const alreadyAdmin = () => new ConflictError('already_admin', 'This account is already an admin.');

export const notAdmin = () => new ConflictError('not_admin', 'This account is not an admin.');

export const accountNotActive = () =>
  new ConflictError('account_not_active', 'Only an active account with a verified email can be an admin.');

export const alreadySuspended = () =>
  new ConflictError('already_suspended', 'This account is already suspended.');

export const notSuspended = () => new ConflictError('not_suspended', 'This account is not suspended.');

export const alreadyRestricted = () =>
  new ConflictError('already_restricted', 'This account is already read-only.');

export const notRestricted = () => new ConflictError('not_restricted', 'This account is not read-only.');

export const notAnAdminAccount = () =>
  new ConflictError('not_admin', "Only an admin's name can be changed here.");

export const accountInUse = () =>
  new ConflictError(
    'account_in_use',
    'This account has a customer or artisan profile, or is an admin, so it cannot be deleted. Suspend it instead.',
  );
