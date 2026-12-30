import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { AgenciesApi } from '../../agencies/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import {
  ACTION_EVENTS,
  isClosed,
  REPORT_SUSPENSION_DAYS,
  type Case,
  type ReportAction,
} from '../domain/case.js';
import { caseClosed, noStaffMember, notStaff, reportsOnly } from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';
import { logCase } from './case-log.js';

export interface ReportActionDeps {
  db: Database;
  cases: CaseRepository;
  jobs: JobsApi;
  identity: Pick<IdentityApi, 'setSuspended'>;
  agencies: Pick<AgenciesApi, 'staffMember'>;
  decisions: DecisionLog;
  events: EventBus;
  clock: Clock;
}

// Who an action on a report is aimed at: the provider on the job, or the agency staff member it is about.
export type ActionTarget = 'provider' | 'staff_member';

export interface ActionInput {
  action: ReportAction;
  reason: string;
  target: ActionTarget;
  days?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// What AskMico does about a private extra-money report: name the agency staff member, contact the provider,
// warn them, pause the job so its money stays in escrow, or suspend the account for a few days. Each step
// goes on the case timeline (admins only), and warnings and suspensions also go in the signed decision log
// against the account.
export class ReportActionService {
  constructor(private readonly deps: ReportActionDeps) {}

  // For agency jobs: which of the agency's staff the report is about. Null clears it.
  async setStaffMember(adminId: string, caseId: string, staffMemberId: string | null): Promise<Case> {
    return this.deps.db.transaction(async () => {
      const item = await this.lockOpenReport(caseId);
      const member = staffMemberId
        ? await this.deps.agencies.staffMember(item.providerId, staffMemberId)
        : null;
      if (staffMemberId && !member) throw notStaff();
      const updated = await this.deps.cases.update(caseId, { staffMemberId }, this.deps.clock.now());
      await logCase(this.deps, item, 'admin', adminId, 'staff_member_set', member?.fullName ?? null);
      return updated;
    });
  }

  // AskMico got in touch with the provider or agency. A message, if given, is sent to them from AskMico.
  async contact(
    adminId: string,
    caseId: string,
    input: { note: string; message: string | null },
  ): Promise<Case> {
    const { db, cases, events, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lockOpenReport(caseId);
      const updated = await cases.update(caseId, { status: 'provider_contacted' }, clock.now());
      await logCase(this.deps, item, 'admin', adminId, 'provider_contacted', input.note);
      if (input.message)
        await events.publish('disputes.admin_action', {
          caseId,
          jobId: item.jobId,
          type: 'provider_contacted',
          recipientId: item.providerId,
          as: 'provider',
          message: input.message,
          until: null,
        });
      return updated;
    });
  }

  async act(adminId: string, caseId: string, input: ActionInput): Promise<Case> {
    return this.deps.db.transaction(async () => {
      const item = await this.lockOpenReport(caseId);
      await this.perform(adminId, item, input);
      return item;
    });
  }

  // Carries out one action on a report already locked by the caller.
  async perform(adminId: string, item: Case, input: ActionInput): Promise<void> {
    const { jobs, identity, events, clock } = this.deps;
    const note = input.reason;
    switch (input.action) {
      case 'pause_job':
        await jobs.pause(adminId, item.jobId, `Extra-money report: ${input.reason}`);
        break;
      case 'resume_job':
        await jobs.resume(adminId, item.jobId);
        break;
      case 'warn': {
        const userId = await this.targetUser(item, input.target);
        await this.record(adminId, userId, 'users.warned', item, { reason: input.reason });
        await events.publish('disputes.admin_action', {
          caseId: item.id,
          jobId: item.jobId,
          type: 'warned',
          recipientId: userId,
          as: 'provider',
          message: input.reason,
          until: null,
        });
        break;
      }
      case 'suspend': {
        const userId = await this.targetUser(item, input.target);
        const days = input.days ?? REPORT_SUSPENSION_DAYS;
        const until = new Date(clock.now().getTime() + days * DAY_MS);
        await identity.setSuspended(userId, true, until);
        await this.record(adminId, userId, 'users.suspended', item, { reason: input.reason, until, days });
        await events.publish('disputes.admin_action', {
          caseId: item.id,
          jobId: item.jobId,
          type: 'suspended',
          recipientId: userId,
          as: 'provider',
          message: input.reason,
          until,
        });
        break;
      }
    }
    await logCase(this.deps, item, 'admin', adminId, ACTION_EVENTS[input.action], note);
  }

  private async targetUser(item: Case, target: ActionTarget): Promise<string> {
    if (target === 'provider') return item.providerId;
    const member = item.staffMemberId
      ? await this.deps.agencies.staffMember(item.providerId, item.staffMemberId)
      : null;
    if (!member?.userId) throw noStaffMember();
    return member.userId;
  }

  // Signed against the account, so it shows in that account's admin activity too.
  private record(
    adminId: string,
    userId: string,
    action: string,
    item: Case,
    details: Record<string, unknown>,
  ) {
    return this.deps.decisions.record({
      adminId,
      action,
      subjectType: 'user',
      subjectId: userId,
      details: { ...details, caseId: item.id, jobId: item.jobId },
    });
  }

  private async lockOpenReport(caseId: string): Promise<Case> {
    const item = await this.deps.cases.lock(caseId);
    if (!item) throw new NotFoundError('Case');
    if (item.kind !== 'extra_money') throw reportsOnly();
    if (isClosed(item.status)) throw caseClosed();
    return item;
  }
}
