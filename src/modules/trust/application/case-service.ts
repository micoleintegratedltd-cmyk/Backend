import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { addDays, NotFoundError, type Clock, type PageCursor } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { alreadyEscalated, caseClosed, notCaseAccount } from '../domain/errors.js';
import type { TrustCaseRepository } from '../domain/repositories.js';
import {
  accountsOf,
  caseReference,
  CASE_TYPES,
  caseTypeOf,
  REPORT_WINDOW_DAYS,
  TARGETS_BY_TYPE,
  type CaseStatus,
  type CaseType,
  type TrustAction,
  type TrustCase,
} from '../domain/trust-case.js';
import type { RelatedRecords } from './related-records.js';
import type { ReportTargets } from './targets.js';

// What users see as the reason on a read-only account. The team's finding stays internal.
const RESTRICTED_REASON = 'Restricted after a trust and safety review.';
// What the owner of a removed service or product is told.
const TAKEDOWN_NOTE = 'Taken down after a report because it breaks AskMico rules.';

export interface ActionInput {
  action: TrustAction;
  finding: string;
  // For restrict: which of the case's accounts. All of them when left out.
  accountIds?: string[];
}

export interface CaseQuery {
  status: 'active' | CaseStatus;
  type?: CaseType;
  limit: number;
  before?: PageCursor;
}

export interface TrustCaseServiceDeps {
  db: Database;
  cases: TrustCaseRepository;
  targets: ReportTargets;
  related: RelatedRecords;
  identity: Pick<IdentityApi, 'getUser' | 'setRestricted'>;
  decisions: DecisionLog;
  events: EventBus;
  clock: Clock;
}

// The trust and safety team's queue: reading cases and acting on them. Every action is signed into the
// decision log with the team's finding.
export class TrustCaseService {
  constructor(private readonly deps: TrustCaseServiceDeps) {}

  async list(query: CaseQuery) {
    const { cases, clock } = this.deps;
    const statuses: CaseStatus[] =
      query.status === 'active' ? ['open', 'watching', 'escalated'] : [query.status];
    const list = await cases.list({
      statuses,
      fraudAlerts: query.type === 'fraud_alert' || undefined,
      targetTypes: query.type && query.type !== 'fraud_alert' ? TARGETS_BY_TYPE[query.type] : undefined,
      limit: query.limit,
      before: query.before,
    });
    const counts = await cases.reportCounts(
      list.map((trustCase) => trustCase.id),
      addDays(clock.now(), -REPORT_WINDOW_DAYS),
    );
    return list.map((trustCase) => ({
      trustCase,
      reports: counts.get(trustCase.id) ?? { total: 0, recent: 0 },
    }));
  }

  // Open cases in each tab of the queue.
  async counts(): Promise<Record<CaseType | 'all', number>> {
    const totals = Object.fromEntries([...CASE_TYPES, 'all'].map((type) => [type, 0])) as Record<
      CaseType | 'all',
      number
    >;
    for (const row of await this.deps.cases.activeCounts()) {
      totals[caseTypeOf(row)] += row.count;
      totals.all += row.count;
    }
    return totals;
  }

  async get(id: string): Promise<TrustCase> {
    const trustCase = await this.deps.cases.find(id);
    if (!trustCase) throw new NotFoundError('Case');
    return trustCase;
  }

  async details(id: string) {
    const { cases, targets, related, decisions, clock } = this.deps;
    const trustCase = await this.get(id);
    const [reports, target, history, counts, records] = await Promise.all([
      cases.reports(id),
      trustCase.targetType && trustCase.targetId
        ? targets.describe(trustCase.targetType, trustCase.targetId)
        : Promise.resolve(null),
      decisions.list({ subjectId: id, limit: 50 }),
      cases.reportCounts([id], addDays(clock.now(), -REPORT_WINDOW_DAYS)),
      related.forAccounts(accountsOf(trustCase)),
    ]);
    return {
      trustCase,
      reports,
      target,
      history,
      reportCounts: counts.get(id) ?? { total: 0, recent: 0 },
      related: records,
    };
  }

  async act(adminId: string, id: string, input: ActionInput): Promise<TrustCase> {
    const { db, cases, targets, decisions, clock } = this.deps;
    let restricted: string[] = [];
    const updated = await db.transaction(async () => {
      await cases.lock(id);
      const trustCase = await this.get(id);
      if (trustCase.status === 'closed') throw caseClosed();
      const now = clock.now();
      const close = { status: 'closed' as const, closedAt: now, updatedAt: now };
      let patch: Partial<TrustCase>;
      switch (input.action) {
        case 'dismiss':
          patch = { ...close, outcome: 'dismissed' };
          break;
        case 'watch':
          patch = { status: 'watching', updatedAt: now };
          break;
        case 'escalate':
          if (trustCase.status === 'escalated') throw alreadyEscalated();
          patch = { status: 'escalated', escalatedAt: now, updatedAt: now };
          break;
        case 'restrict':
          restricted = await this.restrict(adminId, trustCase, input);
          patch = { ...close, outcome: 'restricted' };
          break;
        case 'remove_content':
          await targets.remove(adminId, trustCase.targetType!, trustCase.targetId!, TAKEDOWN_NOTE);
          patch = { ...close, outcome: 'content_removed' };
          break;
      }
      const result = await cases.update(id, patch);
      await decisions.record({
        adminId,
        action: `trust.${input.action}`,
        subjectType: 'trust_case',
        subjectId: id,
        details: {
          reference: caseReference(trustCase),
          finding: input.finding,
          targetType: trustCase.targetType,
          targetId: trustCase.targetId,
          accountIds: input.action === 'restrict' ? restricted : accountsOf(trustCase),
        },
      });
      return result;
    });
    await this.announce(adminId, updated, input.action, restricted);
    return updated;
  }

  // Makes the chosen accounts read-only. Accounts already read-only, and admins, are left as they are.
  private async restrict(adminId: string, trustCase: TrustCase, input: ActionInput): Promise<string[]> {
    const { identity, decisions } = this.deps;
    const accounts = accountsOf(trustCase);
    const chosen = input.accountIds ?? accounts;
    if (chosen.length === 0 || chosen.some((userId) => !accounts.includes(userId))) throw notCaseAccount();
    const done: string[] = [];
    for (const userId of chosen) {
      const user = await identity.getUser(userId);
      if (!user || user.restriction || user.adminRoles.length > 0) continue;
      await identity.setRestricted(userId, RESTRICTED_REASON);
      await decisions.record({
        adminId,
        action: 'users.restricted',
        subjectType: 'user',
        subjectId: userId,
        details: { reason: RESTRICTED_REASON, trustCase: caseReference(trustCase) },
      });
      done.push(userId);
    }
    return done;
  }

  private async announce(adminId: string, trustCase: TrustCase, action: TrustAction, restricted: string[]) {
    const { events } = this.deps;
    if (action === 'escalate') {
      await events.publish('trust.case_escalated', {
        caseId: trustCase.id,
        reference: caseReference(trustCase),
        adminId,
      });
    } else if (action === 'remove_content' && trustCase.ownerId && trustCase.targetType) {
      await events.publish('trust.content_removed', {
        caseId: trustCase.id,
        ownerId: trustCase.ownerId,
        targetType: trustCase.targetType,
      });
    } else if (action === 'restrict' && restricted.length > 0) {
      await events.publish('trust.accounts_restricted', { caseId: trustCase.id, userIds: restricted });
    }
  }
}
