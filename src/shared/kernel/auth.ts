import type { AdminRole } from './admin-roles.js';

export const ROLES = [
  'customer',
  'artisan',
  'sme',
  'agency',
  'agency_staff',
  'vendor',
  'field_verifier',
  'admin',
] as const;
export type Role = (typeof ROLES)[number];

// The roles that win jobs from customers: an artisan, a sole business or an agency. An account holds at most
// one of them, so every job has one clear provider.
export const PROVIDER_ROLES = ['artisan', 'sme', 'agency'] as const satisfies readonly Role[];
export type ProviderRole = (typeof PROVIDER_ROLES)[number];

export const isProviderRole = (role: Role | null | undefined): role is ProviderRole =>
  (PROVIDER_ROLES as readonly (Role | null | undefined)[]).includes(role);

// Which side of a job the caller is on: a provider role works for the provider, every other role for the
// customer.
export const partyOf = (role: Role | null | undefined): 'provider' | 'customer' =>
  isProviderRole(role) ? 'provider' : 'customer';

// Who is calling. The identity module's guard attaches this to the request.
export interface AuthContext {
  userId: string;
  sessionId: string;
  familyId: string;
  role: Role | null;
  // Read-only accounts can look but not post, quote, start chats or take new work.
  restricted: boolean;
  // Which parts of the admin side the account can use. Empty for everyone who isn't an admin.
  adminRoles: readonly AdminRole[];
}
