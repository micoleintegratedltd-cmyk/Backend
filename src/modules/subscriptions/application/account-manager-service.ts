import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { notAnAdmin, plusRequired } from '../domain/errors.js';
import type { SubscriptionRepository } from '../domain/repositories.js';
import type { Subscription } from '../domain/subscription.js';

// Business Plus comes with a dedicated account manager: an AskMico admin who looks after the business.
// Admin picks the manager, and every change is signed and kept.
export class AccountManagerService {
  constructor(
    private readonly deps: {
      db: Database;
      subscriptions: SubscriptionRepository;
      identity: IdentityApi;
      decisions: DecisionLog;
      events: EventBus;
    },
  ) {}

  // Gives the business a manager, or takes theirs away with null.
  async assign(adminId: string, ownerId: string, managerId: string | null): Promise<Subscription> {
    const { db, subscriptions, identity, decisions, events } = this.deps;
    if (managerId) {
      const manager = await identity.getUser(managerId);
      if (manager?.status !== 'active' || !manager.roles.includes('admin')) throw notAnAdmin();
    }
    const saved = await db.transaction(async () => {
      const current = await subscriptions.lock(ownerId);
      if (!current || current.status === 'ended' || current.plan !== 'plus') throw plusRequired();
      const updated = await subscriptions.save({ ...current, accountManagerId: managerId });
      await decisions.record({
        adminId,
        action: 'subscriptions.manager_assigned',
        subjectType: 'subscription',
        subjectId: ownerId,
        details: { from: current.accountManagerId, to: managerId },
      });
      return updated;
    });
    if (managerId) {
      await events.publish('subscriptions.activity', {
        ownerId,
        type: 'manager_assigned',
        plan: saved.plan,
        managerId,
      });
    }
    return saved;
  }
}
