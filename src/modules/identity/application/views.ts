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
  createdAt: string;
}

/** The account as shown to its owner. */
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
  createdAt: user.createdAt.toISOString(),
});
