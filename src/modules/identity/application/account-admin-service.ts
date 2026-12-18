import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import type { UserRepository } from '../domain/repositories.js';
import type { User } from '../domain/user.js';
import type { SessionService } from './session-service.js';

// Changes an admin can make to someone's account. Who may make them, and the record of each change, are the
// users module's job; this only changes the account.
export class AccountAdminService {
  constructor(
    private readonly deps: {
      users: UserRepository;
      sessions: SessionService;
      events: EventBus;
    },
  ) {}

  // Removing the role also signs them out everywhere, since a session keeps the role it was opened with.
  async setAdmin(userId: string, admin: boolean): Promise<void> {
    const { users, sessions } = this.deps;
    await this.load(userId);
    if (admin) return users.addRole(userId, 'admin');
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

  async setSuspended(userId: string, suspended: boolean): Promise<void> {
    const { users, sessions } = this.deps;
    const user = await this.load(userId);
    if (suspended) {
      user.suspend();
      await users.save(user);
      await sessions.logoutEverywhere(userId, 'suspended');
    } else {
      user.reactivate();
      await users.save(user);
    }
    await this.deps.events.publish('identity.account_status_changed', { userId });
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
