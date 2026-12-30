import type { Role } from '../domain/roles.js';
import type { User } from '../domain/user.js';

export interface UserView {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  roles: Role[];
  marketingOptIn: boolean;
  passwordSet: boolean;
  passwordChangedAt: string | null;
  readOnly: boolean;
  createdAt: string;
}

// The account as its owner sees it.
export const toUserView = (user: User): UserView => ({
  id: user.id,
  fullName: user.fullName,
  email: user.email.value,
  phone: user.phone?.value ?? null,
  emailVerified: user.emailVerifiedAt !== null,
  phoneVerified: user.isPhoneVerified,
  roles: [...user.roles],
  marketingOptIn: user.marketingOptIn,
  passwordSet: user.passwordHash !== null,
  passwordChangedAt: user.passwordChangedAt?.toISOString() ?? null,
  // Read-only accounts can look but not post, quote, start chats or take new work.
  readOnly: user.restrictedAt !== null,
  createdAt: user.createdAt.toISOString(),
});
