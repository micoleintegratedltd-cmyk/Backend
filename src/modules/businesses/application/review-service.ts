import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock, type PageCursor } from '../../../shared/kernel/index.js';
import { notReviewable } from '../domain/errors.js';
import type { Offering, OfferingStatus } from '../domain/offering.js';
import type { OfferingRepository } from '../domain/repositories.js';

export interface OfferingReviewDeps {
  db: Database;
  offerings: OfferingRepository;
  decisions: DecisionLog;
  events: EventBus;
  clock: Clock;
}

// Admin checks services after they go live and can send one back for changes or reject it. Every decision
// is signed and kept.
export class OfferingReviewService {
  constructor(private readonly deps: OfferingReviewDeps) {}

  list(statuses: OfferingStatus[], limit: number, before?: PageCursor): Promise<Offering[]> {
    return this.deps.offerings.listByStatus(statuses, limit, before);
  }

  async get(id: string): Promise<Offering> {
    const offering = await this.deps.offerings.find(id);
    if (!offering) throw new NotFoundError('Service');
    return offering;
  }

  // Takes the service off the page until the business fixes it and publishes it again.
  returnForChanges(adminId: string, id: string, note: string): Promise<Offering> {
    return this.decide(adminId, id, 'returned', note, ['live']);
  }

  // Takes the service off the page for good.
  reject(adminId: string, id: string, note: string): Promise<Offering> {
    return this.decide(adminId, id, 'rejected', note, ['live', 'returned']);
  }

  private async decide(
    adminId: string,
    id: string,
    decision: 'returned' | 'rejected',
    note: string,
    from: OfferingStatus[],
  ): Promise<Offering> {
    const { db, offerings, decisions, events, clock } = this.deps;
    const offering = await db.transaction(async () => {
      const current = await this.get(id);
      if (!from.includes(current.status)) throw notReviewable();
      const updated = await offerings.update(id, {
        status: decision,
        reviewNote: note,
        reviewedAt: clock.now(),
      });
      await decisions.record({
        adminId,
        action: `businesses.service_${decision}`,
        subjectType: 'business_service',
        subjectId: id,
        details: { ownerId: current.ownerId, title: current.title, note },
      });
      return updated;
    });
    await events.publish('businesses.service_reviewed', {
      ownerId: offering.ownerId,
      serviceId: offering.id,
      title: offering.title,
      decision,
      note,
    });
    await events.publish('businesses.listing_changed', { ownerId: offering.ownerId });
    return offering;
  }
}
