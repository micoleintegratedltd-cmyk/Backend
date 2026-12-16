import { canDelete, type AccountDetails } from './user-admin-service.js';

export const toAccountView = (account: AccountDetails) => ({
  id: account.user.id,
  fullName: account.user.fullName,
  email: account.user.email,
  emailVerified: account.user.emailVerified,
  phone: account.user.phone,
  phoneVerified: account.user.phoneVerified,
  status: account.user.status,
  roles: account.user.roles,
  profiles: account.profiles,
  canDelete: canDelete(account),
  createdAt: account.user.createdAt,
});
