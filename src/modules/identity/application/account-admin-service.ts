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
