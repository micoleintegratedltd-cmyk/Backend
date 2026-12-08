import type { Role } from '../../../shared/kernel/index.js';

export { ROLES, type Role } from '../../../shared/kernel/index.js';

// Roles people can pick at sign-up today. The others are kept for features we haven't built yet.
export const SIGNUP_ROLES = ['customer', 'artisan'] as const satisfies readonly Role[];
export type SignupRole = (typeof SIGNUP_ROLES)[number];
