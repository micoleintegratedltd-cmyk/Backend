import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import { NotFoundError, type AdminRole, type Clock } from '../../../shared/kernel/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { IdentityApi, UserListFilter, UserSummary } from '../../identity/index.js';
import {
  accountInUse,
  accountNotActive,
  alreadyRestricted,
  alreadySuspended,
  notAdmin,
  notAnAdminAccount,
  notOnYourself,
  notRestricted,
  notSuspended,
} from '../domain/errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface UserAdminDependencies {
  db: Database;
  clock: Clock;
  identity: IdentityApi;
  customers: CustomersApi;
  artisans: ArtisansApi;
  decisions: DecisionLog;
}

export type AccountActivity =
  | { kind: 'signed_in'; at: Date; device: string; ip: string; ended: boolean }
  | { kind: 'admin_action'; at: Date; action: string; by: string | null; details: unknown };

export interface AccountDetails {
  user: UserSummary;
  profiles: { customer: boolean; artisan: boolean };
}

// Lets admins find accounts, make or remove admins and give out their roles, suspend, restrict and delete
// accounts, and keep notes. Only super admins can change admins, and nobody can change their own account, so
// there is always at least one super admin left. Every change is signed into the decision log.
export class UserAdminService {
  constructor(private readonly deps: UserAdminDependencies) {}

  list(filter: UserListFilter) {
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

  // Makes the account an admin with these roles, or changes the roles of one who already is. Sending the
  // roles it already has changes nothing.
  async setAdminRoles(adminId: string, userId: string, roles: AdminRole[]): Promise<AccountDetails> {
    if (adminId === userId) throw notOnYourself();
    const { user } = await this.get(userId);
    const wanted = [...new Set(roles)];
    if (!user.roles.includes('admin')) {
      await this.change(adminId, userId, 'users.admin_granted', { roles: wanted }, async ({ user }) => {
        if (user.status !== 'active' || !user.emailVerified) throw accountNotActive();
        await this.deps.identity.setAdmin(userId, wanted);
      });
    } else if (!sameRoles(user.adminRoles, wanted)) {
      const details = { from: user.adminRoles, to: wanted };
      await this.change(adminId, userId, 'users.admin_roles_changed', details, () =>
        this.deps.identity.setAdmin(userId, wanted),
      );
    }
    return this.get(userId);
  }

  async removeAdmin(adminId: string, userId: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.admin_removed', {}, async ({ user }) => {
      if (!user.roles.includes('admin')) throw notAdmin();
      await this.deps.identity.setAdmin(userId, null);
    });
    return this.get(userId);
  }

  // Without days the suspension lasts until an admin lifts it; with them it lifts itself.
  async suspend(adminId: string, userId: string, reason: string, days?: number): Promise<AccountDetails> {
    const until = days ? new Date(this.deps.clock.now().getTime() + days * DAY_MS) : null;
    const details = { reason, until: until?.toISOString() ?? null };
    await this.change(adminId, userId, 'users.suspended', details, async ({ user }) => {
      if (user.status === 'suspended') throw alreadySuspended();
      await this.deps.identity.setSuspended(userId, true, until);
    });
    return this.get(userId);
  }

  // Read-only: they can sign in, see their work and be paid, but can't post, quote, start chats or take new
  // work.
  async restrict(adminId: string, userId: string, reason: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.restricted', { reason }, async ({ user }) => {
      if (user.restriction) throw alreadyRestricted();
      await this.deps.identity.setRestricted(userId, reason);
    });
    return this.get(userId);
  }

  async unrestrict(adminId: string, userId: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.unrestricted', {}, async ({ user }) => {
      if (!user.restriction) throw notRestricted();
      await this.deps.identity.setRestricted(userId, null);
    });
    return this.get(userId);
  }

  // Fixes another admin's name as it shows on their work.
  async renameAdmin(adminId: string, userId: string, fullName: string): Promise<AccountDetails> {
    await this.change(adminId, userId, 'users.admin_renamed', { fullName }, async ({ user }) => {
      if (!user.roles.includes('admin')) throw notAnAdminAccount();
      await this.deps.identity.renameUser(userId, fullName);
    });
    return this.get(userId);
  }

  async addNote(adminId: string, userId: string, body: string) {
    await this.get(userId);
    return this.deps.identity.addAdminNote(userId, adminId, body);
  }

  async notes(userId: string) {
    await this.get(userId);
    const notes = await this.deps.identity.adminNotes(userId);
    const names = await this.names(notes.map((note) => note.authorId));
    return notes.map((note) => ({ ...note, authorName: names.get(note.authorId) ?? null }));
  }

  // Sign-ins and what admins did to the account, newest first.
  async activity(userId: string): Promise<AccountActivity[]> {
    await this.get(userId);
    const [signIns, decisions] = await Promise.all([
      this.deps.identity.signIns(userId),
      this.deps.decisions.list({ subjectId: userId, limit: 50 }),
    ]);
    const names = await this.names(decisions.map((decision) => decision.adminId));
    const items: AccountActivity[] = [
      ...signIns.map((signIn) => ({
        kind: 'signed_in' as const,
        at: signIn.at,
        device: signIn.userAgent,
        ip: signIn.ip,
        ended: signIn.revokedAt !== null,
      })),
      ...decisions.map((decision) => ({
        kind: 'admin_action' as const,
        at: decision.createdAt,
        action: decision.action,
        by: names.get(decision.adminId) ?? null,
        details: decision.details,
      })),
    ];
    return items.sort((a, b) => b.at.getTime() - a.at.getTime());
  }

  private async names(userIds: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(userIds)];
    const users = await Promise.all(unique.map((id) => this.deps.identity.getUser(id)));
    return new Map(users.flatMap((user) => (user ? [[user.id, user.fullName] as const] : [])));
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

const sameRoles = (held: readonly AdminRole[], wanted: readonly AdminRole[]): boolean =>
  held.length === wanted.length && wanted.every((role) => held.includes(role));

// An account can be deleted only if nothing else in the app points at it.
export const canDelete = ({ user, profiles }: AccountDetails): boolean =>
  !profiles.customer && !profiles.artisan && !user.roles.includes('admin');
