import { maskEmail } from '../../../shared/kernel/index.js';
import type { UserSummary } from '../../identity/index.js';
import { canDelete, type AccountDetails } from './user-admin-service.js';

export const toAccountView = (account: AccountDetails) => ({
  id: account.user.id,
  fullName: account.user.fullName,
  email: account.user.email,
  emailVerified: account.user.emailVerified,
  phone: account.user.phone,
  phoneVerified: account.user.phoneVerified,
  status: account.user.status,
  suspendedUntil: account.user.suspendedUntil,
  restriction: account.user.restriction,
  roles: account.user.roles,
  adminRoles: account.user.adminRoles,
  profiles: account.profiles,
  canDelete: canDelete(account),
  createdAt: account.user.createdAt,
});

// A row in the admin list of accounts. The email is masked until admin opens the account.
export const toAccountRow = (user: UserSummary) => ({
  id: user.id,
  fullName: user.fullName,
  email: maskEmail(user.email),
  status: user.status,
  restricted: user.restriction !== null,
  roles: user.roles,
  adminRoles: user.adminRoles,
  createdAt: user.createdAt,
});
