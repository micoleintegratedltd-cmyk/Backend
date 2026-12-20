import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { Role } from '../../../shared/kernel/index.js';
import type { IdentityApi, UserSummary } from '../../identity/index.js';
import {
  accountInUse,
  accountNotActive,
  alreadyAdmin,
  alreadySuspended,
  notAdmin,
  notOnYourself,
  notSuspended,
} from '../domain/errors.js';

export interface UserAdminDependencies {
  db: Database;
  identity: IdentityApi;
  customers: CustomersApi;
  artisans: ArtisansApi;
  decisions: DecisionLog;
}

export interface AccountDetails {
  user: UserSummary;
  profiles: { customer: boolean; artisan: boolean };
}

// Lets admins find accounts, make or remove admins, suspend and delete accounts. Admins can't change their own
// account, so there is always at least one admin left. Every change is signed into the decision log.
export class UserAdminService {
  constructor(private readonly deps: UserAdminDependencies) {}

  list(filter: { role?: Role; status?: 'pending_verification' | 'active' | 'suspended'; limit: number }) {
    return this.deps.identity.listUsers(filter);
  }

  countByRole() {
    return this.deps.identity.countUsersByRole();
  }

  async findByEmail(email: string): Promise<AccountDetails> {
    return this.details(await this.deps.identity.findUserByEmail(email));
  }

  async get(userId: string): Promise<AccountDetails> {
    return this.details(await this.deps.identity.getUser(userId));
  }

  async grantAdmin(adminId: string, userId: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.admin_granted', {}, async ({ user }) => {
      if (user.roles.includes('admin')) throw alreadyAdmin();
      if (user.status !== 'active' || !user.emailVerified) throw accountNotActive();
      await this.deps.identity.setAdmin(userId, true);
    });
    return this.get(userId);
  }

  async removeAdmin(adminId: string, userId: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.admin_removed', {}, async ({ user }) => {
      if (!user.roles.includes('admin')) throw notAdmin();
      await this.deps.identity.setAdmin(userId, false);
    });
    return this.get(userId);
  }

  async suspend(adminId: string, userId: string, reason: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.suspended', { reason }, async ({ user }) => {
      if (user.status === 'suspended') throw alreadySuspended();
      await this.deps.identity.setSuspended(userId, true);
    });
    return this.get(userId);
  }

  async reactivate(adminId: string, userId: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.reactivated', {}, async ({ user }) => {
      if (user.status !== 'suspended') throw notSuspended();
      await this.deps.identity.setSuspended(userId, false);
    });
    return this.get(userId);
  }

  // Only for accounts that never did anything, like a sign-up that went nowhere. Anything else is suspended.
  async delete(adminId: string, userId: string): Promise<void> {
    await this.change(adminId, userId, 'users.deleted', {}, async (account) => {
      if (!canDelete(account)) throw accountInUse();
      await this.deps.identity.deleteUser(userId);
    });
  }

  // Makes one change to someone else's account and signs it into the decision log, in one transaction.
  private async change(
    adminId: string,
    userId: string,
    action: string,
    details: Record<string, unknown>,
    apply: (account: AccountDetails) => Promise<void>,
  ): Promise<void> {
    if (adminId === userId) throw notOnYourself();
    const { db, decisions } = this.deps;
    await db.transaction(async () => {
      await apply(await this.get(userId));
      await decisions.record({ adminId, action, subjectType: 'user', subjectId: userId, details });
    });
  }

  private async details(user: UserSummary | null): Promise<AccountDetails> {
    if (!user) throw new NotFoundError('Account');
    // One after the other: inside a transaction both would share one connection.
    const customer = await this.deps.customers.hasProfile(user.id);
    const artisan = await this.deps.artisans.hasProfile(user.id);
    return { user, profiles: { customer, artisan } };
  }
}

// An account can be deleted only if nothing else in the app points at it.
export const canDelete = ({ user, profiles }: AccountDetails): boolean =>
  !profiles.customer && !profiles.artisan && !user.roles.includes('admin');
