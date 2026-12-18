import { isProviderRole, type Role } from '../../../shared/kernel/index.js';

export { ROLES, type Role } from '../../../shared/kernel/index.js';

// Roles people can pick at sign-up or add later themselves. Agency staff, field officers and admins are only
// ever given a role by someone else.
export const SIGNUP_ROLES = [
  'customer',
  'artisan',
  'sme',
  'agency',
  'vendor',
] as const satisfies readonly Role[];
export type SignupRole = (typeof SIGNUP_ROLES)[number];

// An account wins jobs as one kind of provider only: an artisan, a sole business or an agency. Agency staff
// work for one agency, so they can't run their own provider account on the same login.
export const clashesWith = (held: readonly Role[], wanted: Role): Role | null => {
  const providerLike = (role: Role) => isProviderRole(role) || role === 'agency_staff';
  if (!providerLike(wanted)) return null;
  return held.find((role) => role !== wanted && providerLike(role)) ?? null;
};
