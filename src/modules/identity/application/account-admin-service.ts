import type { EventBus } from '../../../shared/events/index.js';
import { newId, NotFoundError, type AdminRole, type Clock } from '../../../shared/kernel/index.js';
import type { AdminNote, AdminNoteRepository, UserRepository } from '../domain/repositories.js';
import type { User } from '../domain/user.js';
import type { SessionService } from './session-service.js';

// Changes an admin can make to someone's account. Who may make them, and the record of each change, are the
// users module's job; this only changes the account.
export class AccountAdminService {
  constructor(
    private readonly deps: {
      users: UserRepository;
      notes: AdminNoteRepository;
      sessions: SessionService;
      events: EventBus;
      clock: Clock;
    },
  ) {}

  // Makes the account an admin with these roles, or changes the roles of one who already is; new roles count
  // from their next request. Null takes the admin role away and signs them out everywhere, since a session
  // keeps the role it was opened with.
  async setAdmin(userId: string, roles: readonly AdminRole[] | null): Promise<void> {
    const { users, sessions } = this.deps;
    const user = await this.load(userId);
    user.setAdminRoles(roles ?? []);
    await users.save(user);
    if (roles) return users.addRole(userId, 'admin');
    await users.removeRole(userId, 'admin');
    await sessions.logoutEverywhere(userId, 'admin_removed');
  }

  // Field verification officers work only on the cases admin gives them. Taking the role away signs them out.
  async setFieldVerifier(userId: string, officer: boolean): Promise<void> {
    const { users, sessions } = this.deps;
    await this.load(userId);
    if (officer) return users.addRole(userId, 'field_verifier');
    await users.removeRole(userId, 'field_verifier');
    await sessions.logoutEverywhere(userId, 'officer_removed');
  }

  // Agency staff work for one agency. Taking the role away signs them out everywhere.
  async setAgencyStaff(userId: string, staff: boolean): Promise<void> {
    const { users, sessions } = this.deps;
    await this.load(userId);
    if (staff) return users.addRole(userId, 'agency_staff');
    await users.removeRole(userId, 'agency_staff');
    await sessions.logoutEverywhere(userId, 'staff_removed');
  }

  // A suspension can have an end date, after which it lifts itself.
  async setSuspended(userId: string, suspended: boolean, until: Date | null = null): Promise<void> {
    const { users, sessions } = this.deps;
    const user = await this.load(userId);
    if (suspended) {
      user.suspend(until);
      await users.save(user);
      await sessions.logoutEverywhere(userId, 'suspended');
    } else {
      user.reactivate();
      await users.save(user);
    }
    await this.deps.events.publish('identity.account_status_changed', { userId });
  }

  // Read-only, or back to normal when the reason is null. Restricted people stay signed in.
  async setRestricted(userId: string, reason: string | null): Promise<void> {
    const user = await this.load(userId);
    if (reason) user.restrict(reason, this.deps.clock.now());
    else user.unrestrict();
    await this.deps.users.save(user);
  }

  async addNote(userId: string, authorId: string, body: string): Promise<AdminNote> {
    await this.load(userId);
    const note = { id: newId(), userId, authorId, body, createdAt: this.deps.clock.now() };
    await this.deps.notes.add(note);
    return note;
  }

  notes(userId: string, limit = 100): Promise<AdminNote[]> {
    return this.deps.notes.list(userId, limit);
  }

  signIns(userId: string, limit = 20) {
    return this.deps.sessions.recentSignIns(userId, limit);
  }

  // Lifts suspensions whose end date has passed. Returns how many.
  async liftEndedSuspensions(): Promise<number> {
    const { users, events, clock } = this.deps;
    const ended = await users.suspensionsEnded(clock.now());
    for (const user of ended) {
      user.reactivate();
      await users.save(user);
      await events.publish('identity.account_status_changed', { userId: user.id });
    }
    return ended.length;
  }

  async delete(userId: string): Promise<void> {
    await this.load(userId);
    await this.deps.users.delete(userId);
    await this.deps.events.publish('identity.user_deleted', { userId });
  }

  private async load(userId: string): Promise<User> {
    const user = await this.deps.users.findById(userId);
    if (!user) throw new NotFoundError('Account');
    return user;
  }
}
