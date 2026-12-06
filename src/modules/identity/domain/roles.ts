import type { Role } from '../../../shared/kernel/index.js';

export { ROLES, type Role } from '../../../shared/kernel/index.js';

/** Roles a person can pick at sign-up today; the rest are reserved for later modules. */
export const SIGNUP_ROLES = ['customer', 'artisan'] as const satisfies readonly Role[];
export type SignupRole = (typeof SIGNUP_ROLES)[number];
