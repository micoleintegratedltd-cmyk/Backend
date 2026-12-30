import type { AuditSigner } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import {
  canUseArea,
  NotFoundError,
  type Clock,
  type Kobo,
  type PageCursor,
} from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { JobsApi } from '../../jobs/index.js';
import {
  ACTION_EVENTS,
  AWAITING_RESPONSE,
  DISPUTE_OUTCOMES,
  EVIDENCE_DAYS,
  isClosed,
  REPORT_OUTCOMES,
  type Case,
  type CaseKind,
  type CaseOutcome,
  type CaseParty,
  type CaseStatus,
  type DecisionAction,
} from '../domain/case.js';
import {
  caseClosed,
  caseNotReady,
  notAnAdmin,
  providerCantSeeReport,
  reportsOnly,
  wrongOutcome,
} from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';
import { logCase } from './case-log.js';
import type { ActionTarget, ReportActionService } from './report-action-service.js';

export interface CaseAdminDeps {
  db: Database;
  cases: CaseRepository;
  jobs: JobsApi;
  identity: Pick<IdentityApi, 'getUser'>;
  actions: ReportActionService;
  signer: AuditSigner;
  events: EventBus;
  clock: Clock;
}

export interface DecideInput {
  outcome: CaseOutcome;
  providerKobo?: Kobo;
  note: string;
  // Extra-money reports only: what AskMico did about it, carried out now if it wasn't already.
  action?: DecisionAction;
  target?: ActionTarget;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// AskMico's side of disputes and reports: the queue, who owns each case, asking either side for evidence,
// notes, and the signed decision.
export class CaseAdminService {
  constructor(private readonly deps: CaseAdminDeps) {}

  list(filter: {
    kind?: CaseKind;
    status?: CaseStatus;
    ownerId?: string | null;
    before?: PageCursor;
    limit: number;
  }): Promise<Case[]> {
    return this.deps.cases.list({
      kinds: filter.kind ? [filter.kind] : undefined,
      statuses: filter.status ? [filter.status] : undefined,
      ownerId: filter.ownerId,
      before: filter.before,
      limit: filter.limit,
    });
  }

  async get(caseId: string): Promise<Case> {
    const item = await this.deps.cases.find(caseId);
    if (!item) throw new NotFoundError('Case');
    return item;
  }

  // An admin's note on the case, such as having called the artisan.
  async note(adminId: string, caseId: string, note: string): Promise<Case> {
    return this.deps.db.transaction(async () => {
      const item = await this.lock(caseId);
      await logCase(this.deps, item, 'admin', adminId, 'admin_note', note);
      return item;
    });
  }

  // Gives the case to an admin to look after, or takes it off them with null. The new owner is told.
  async assign(adminId: string, caseId: string, ownerId: string | null): Promise<Case> {
    const { db, cases, identity, events, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lock(caseId);
      const owner = ownerId ? await identity.getUser(ownerId) : null;
      if (ownerId && !(owner && canUseArea(owner.adminRoles, 'disputes'))) throw notAnAdmin();
      const updated = await cases.update(caseId, { ownerId }, clock.now());
      await logCase(this.deps, item, 'admin', adminId, 'owner_assigned', owner?.fullName ?? null);
      if (ownerId && ownerId !== adminId)
        await events.publish('disputes.admin_action', {
          caseId,
          jobId: item.jobId,
          type: 'owner_assigned',
          recipientId: ownerId,
          as: 'provider',
          message: null,
          until: null,
        });
      return updated;
    });
  }

  // Asks one side for more evidence by a date. They answer by adding an update to the case. The provider
  // never sees an extra-money report, so only the customer can be asked on one.
  async requestEvidence(
    adminId: string,
    caseId: string,
    input: { from: CaseParty; note: string; days?: number },
  ): Promise<Case> {
    const { db, cases, events, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lock(caseId);
      if (isClosed(item.status)) throw caseClosed();
      if (item.kind === 'extra_money' && input.from === 'provider') throw providerCantSeeReport();
      const now = clock.now();
      const dueAt = new Date(now.getTime() + (input.days ?? EVIDENCE_DAYS) * DAY_MS);
      await cases.addEvidenceRequest({
        caseId,
        party: input.from,
        note: input.note,
        dueAt,
        requestedBy: adminId,
        createdAt: now,
      });
      await logCase(this.deps, item, 'admin', adminId, `evidence_requested_from_${input.from}`, input.note);
      await events.publish('disputes.admin_action', {
        caseId,
        jobId: item.jobId,
        type: 'evidence_requested',
        recipientId: input.from === 'customer' ? item.customerId : item.providerId,
        as: input.from,
        message: input.note,
        until: dueAt,
      });
      return item;
    });
  }

  // AskMico's decision. For a dispute it also moves the job's money. For an extra-money report it records
  // what was done about it, carrying out that action now unless it already happened on this case. The
  // decision, the amounts and the action are signed.
  async decide(adminId: string, caseId: string, input: DecideInput): Promise<Case> {
    const { db, cases, jobs, signer, events, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lock(caseId);
      if (isClosed(item.status)) throw caseClosed();
      const allowed: readonly CaseOutcome[] = item.kind === 'dispute' ? DISPUTE_OUTCOMES : REPORT_OUTCOMES;
      if (!allowed.includes(input.outcome)) throw wrongOutcome();
      if (AWAITING_RESPONSE.includes(item.status)) throw caseNotReady();
      if (item.kind === 'dispute' && input.action) throw reportsOnly();

      let money: { providerKobo: Kobo; customerKobo: Kobo } | null = null;
      if (item.kind === 'dispute') {
        money = await jobs.settleDispute(item.jobId, {
          outcome: input.outcome as (typeof DISPUTE_OUTCOMES)[number],
          providerKobo: input.providerKobo,
          adminId,
        });
      }
      const action = item.kind === 'extra_money' ? (input.action ?? 'none') : null;
      if (action && action !== 'none' && !(await this.alreadyDone(item, action)))
        await this.deps.actions.perform(adminId, item, {
          action,
          reason: input.note,
          target: input.target ?? 'provider',
        });

      const decidedAt = clock.now();
      const record = {
        caseId,
        kind: item.kind,
        jobId: item.jobId,
        customerId: item.customerId,
        providerId: item.providerId,
        outcome: input.outcome,
        providerKobo: money?.providerKobo ?? null,
        customerKobo: money?.customerKobo ?? null,
        action,
        note: input.note,
        decidedBy: adminId,
        decidedAt: decidedAt.toISOString(),
      };
      const decided = await cases.update(
        caseId,
        {
          status: 'resolved',
          outcome: input.outcome,
          providerKobo: money?.providerKobo ?? null,
          customerKobo: money?.customerKobo ?? null,
          decisionNote: input.note,
          decisionAction: action,
          decidedBy: adminId,
          decidedAt,
          record,
          signature: signer.sign(record),
        },
        decidedAt,
      );
      await logCase(this.deps, item, 'admin', adminId, 'decided', input.note);
      await events.publish('disputes.decided', {
        caseId,
        kind: item.kind,
        jobId: item.jobId,
        customerId: item.customerId,
        providerId: item.providerId,
        outcome: input.outcome,
      });
      return decided;
    });
  }

  // Whether this action was already carried out on the case, so deciding doesn't warn or suspend twice.
  private async alreadyDone(item: Case, action: Exclude<DecisionAction, 'none'>): Promise<boolean> {
    if (action === 'pause_job') return (await this.deps.jobs.get(item.jobId))?.paused ?? false;
    const events = await this.deps.cases.events(item.id);
    return events.some((event) => event.type === ACTION_EVENTS[action]);
  }

  private async lock(caseId: string): Promise<Case> {
    const item = await this.deps.cases.lock(caseId);
    if (!item) throw new NotFoundError('Case');
    return item;
  }
}
