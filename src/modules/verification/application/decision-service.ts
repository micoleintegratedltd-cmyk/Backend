import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import { CLOSED, CORRECTION_DAYS, DECIDABLE, type Decision, type VerificationCase } from '../domain/case.js';
import { reasonRequired, wrongStatus } from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';
import type { Subjects } from './subjects.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DECIDED: string[] = ['approved', 'rejected', 'review_required', 'suspended'];

export interface DecisionServiceDeps {
  db: Database;
  cases: CaseRepository;
  subjects: Subjects;
  decisions: DecisionLog;
  events: EventBus;
  clock: Clock;
  logger: Logger;
}

// Admin's final word on a case, and keeping cases in step when artisans and businesses change on their side.
export class DecisionService {
  constructor(private readonly deps: DecisionServiceDeps) {}

  // Approves, rejects or asks for a correction within 14 days. The decision is signed and kept, and the
  // artisan or business is updated in the same transaction.
  async decide(
    adminId: string,
    caseId: string,
    decision: Decision,
    reason: string | null,
  ): Promise<VerificationCase> {
    if (decision !== 'approved' && !reason) throw reasonRequired();
    const { db, cases, subjects, decisions, clock } = this.deps;
    const updated = await db.transaction(async () => {
      if (!(await cases.find(caseId))) throw new NotFoundError('Case');
      await cases.lock(caseId);
      const verification = (await cases.find(caseId))!;
      if (!DECIDABLE.includes(verification.status)) throw wrongStatus('be decided');
      const now = clock.now();
      const dueAt =
        decision === 'review_required' ? new Date(now.getTime() + CORRECTION_DAYS * DAY_MS) : null;
      const saved = await cases.update(caseId, {
        status: decision,
        decision,
        decisionReason: reason,
        decidedAt: now,
        dueAt,
      });
      await cases.addEntry(caseId, { authorId: adminId, kind: `decided_${decision}`, body: reason, at: now });
      await decisions.record({
        adminId,
        action: 'verification.decided',
        subjectType: 'verification_case',
        subjectId: caseId,
        details: {
          decision,
          reason,
          subjectType: verification.subjectType,
          subjectId: verification.subjectId,
          officerId: verification.officerId,
          finding: verification.finding,
          dueAt: dueAt?.toISOString() ?? null,
        },
      });
      await subjects.apply(saved, adminId, decision, reason, now);
      return saved;
    });
    await this.deps.events.publish('verification.activity', {
      caseId,
      subjectId: updated.subjectId,
      subjectType: updated.subjectType,
      officerId: updated.officerId,
      type: 'decided',
      decision,
      note: reason,
    });
    return updated;
  }

  // An artisan sent their application: open a case for it, or reopen the one waiting for their correction.
  async artisanSubmitted(userId: string): Promise<void> {
    const { cases, clock } = this.deps;
    await this.deps.db.transaction(async () => {
      const now = clock.now();
      const current = await cases.latestFor(userId);
      if (current && ['review_required', 'needs_documents'].includes(current.status)) {
        await cases.lock(current.id);
        await cases.addEntry(current.id, { authorId: userId, kind: 'resubmitted', at: now });
        await cases.update(current.id, { status: 'pending', submittedAt: now, dueAt: null });
        return;
      }
      if (current && !CLOSED.includes(current.status)) return;
      const opened = await cases.create('artisan', userId, 'pending');
      await cases.update(opened.id, { submittedAt: now });
      await cases.addEntry(opened.id, { authorId: userId, kind: 'submitted', at: now });
    });
  }

  // Admin decided an artisan application on the older artisan review screen. The case follows, unless the
  // decision came from the case itself.
  async artisanReviewed(
    userId: string,
    reviewerId: string,
    decision: 'approved' | 'rejected',
    reason: string | null,
  ): Promise<void> {
    const { cases, clock } = this.deps;
    const decided = await this.deps.db.transaction(async () => {
      const current = await cases.latestFor(userId);
      if (!current || DECIDED.includes(current.status)) return null;
      await cases.lock(current.id);
      const now = clock.now();
      await cases.addEntry(current.id, {
        authorId: reviewerId,
        kind: `decided_${decision}`,
        body: reason,
        at: now,
      });
      return cases.update(current.id, { status: decision, decision, decisionReason: reason, decidedAt: now });
    });
    // The artisan and the officer hear about it the same way as a decision made on the case.
    if (decided) {
      await this.deps.events.publish('verification.activity', {
        caseId: decided.id,
        subjectId: userId,
        subjectType: decided.subjectType,
        officerId: decided.officerId,
        type: 'decided',
        decision,
        note: reason,
      });
    }
  }

  // A verified business changed its name or address: the approved case asks for fresh documents.
  async reverificationNeeded(ownerId: string): Promise<void> {
    const { cases, clock } = this.deps;
    const reopened = await this.deps.db.transaction(async () => {
      const current = await cases.latestFor(ownerId);
      if (current?.status !== 'approved') return null;
      await cases.lock(current.id);
      const now = clock.now();
      const reason = 'Your business name or address changed. Send documents that show the new details.';
      await cases.addEntry(current.id, {
        authorId: null,
        kind: 'reverification_needed',
        body: reason,
        at: now,
      });
      return cases.update(current.id, {
        status: 'review_required',
        decision: 'review_required',
        decisionReason: reason,
        dueAt: new Date(now.getTime() + CORRECTION_DAYS * DAY_MS),
      });
    });
    if (reopened) {
      await this.deps.events.publish('verification.activity', {
        caseId: reopened.id,
        subjectId: ownerId,
        subjectType: reopened.subjectType,
        officerId: null,
        type: 'decided',
        decision: 'review_required',
        note: reopened.decisionReason,
      });
    }
  }

  // Closes cases whose correction window ran out: they end as rejected, and the provider can apply again.
  // Rework the officer didn't finish in time pauses the case and hands it back to admin.
  async sweep(): Promise<number> {
    const { cases, clock, subjects } = this.deps;
    const now = clock.now();
    let closed = 0;
    for (const overdue of await cases.overdue(now)) {
      try {
        if (overdue.status === 'rework') {
          if (await this.reworkExpired(overdue.id, now)) closed += 1;
          continue;
        }
        await this.deps.db.transaction(async () => {
          await cases.lock(overdue.id);
          const current = await cases.find(overdue.id);
          if (!current?.dueAt || current.dueAt >= now) return;
          if (!['needs_documents', 'review_required'].includes(current.status)) return;
          const reason = 'The time to correct this application ran out.';
          const saved = await cases.update(current.id, {
            status: 'rejected',
            decision: 'rejected',
            decisionReason: reason,
            decidedAt: now,
            dueAt: null,
          });
          await cases.addEntry(current.id, {
            authorId: null,
            kind: 'correction_expired',
            body: reason,
            at: now,
          });
          await subjects.lapse(saved);
          closed += 1;
        });
      } catch (error) {
        this.deps.logger.error({ err: error, caseId: overdue.id }, 'could not close an overdue case');
      }
    }
    return closed;
  }

  private async reworkExpired(caseId: string, now: Date): Promise<boolean> {
    const { cases } = this.deps;
    const paused = await this.deps.db.transaction(async () => {
      await cases.lock(caseId);
      const current = await cases.find(caseId);
      if (current?.status !== 'rework' || !current.dueAt || current.dueAt >= now) return null;
      await cases.addEntry(caseId, {
        authorId: null,
        kind: 'rework_expired',
        body: 'The officer did not send the rework in time.',
        at: now,
      });
      return cases.update(caseId, { status: 'paused', dueAt: null });
    });
    if (!paused) return false;
    await this.deps.events.publish('verification.activity', {
      caseId,
      subjectId: paused.subjectId,
      subjectType: paused.subjectType,
      officerId: paused.officerId,
      type: 'rework_expired',
    });
    return true;
  }
}
