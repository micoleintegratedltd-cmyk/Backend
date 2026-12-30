import type { AuditSigner } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { JobsApi } from '../../jobs/index.js';
import {
  DISPUTE_OUTCOMES,
  MAX_CASE_FILES,
  REPORT_OUTCOMES,
  RESPONSE_HOURS,
  visibleTo,
  type AskedVia,
  type Case,
  type CaseActor,
  type CaseOutcome,
  type DisputeReason,
} from '../domain/case.js';
import {
  alreadyResponded,
  caseClosed,
  caseExists,
  caseNotReady,
  tooManyFiles,
  wrongOutcome,
} from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';

export const CASE_UPLOAD: UploadKind = {
  prefix: 'cases',
  maxBytes: 20 * 1024 * 1024,
  contentTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'video/mp4',
    // Voice notes: Safari records mp4, Chrome and Android webm, some phones ogg.
    'audio/mp4',
    'audio/mpeg',
    'audio/webm',
    'audio/ogg',
  ],
};

export interface CaseServiceDeps {
  db: Database;
  cases: CaseRepository;
  jobs: JobsApi;
  uploads: Uploads;
  signer: AuditSigner;
  events: EventBus;
  clock: Clock;
}

// Disputes about a job's work, and private reports of artisans asking for money outside AskMico. AskMico
// decides both, and each decision is signed.
export class CaseService {
  constructor(private readonly deps: CaseServiceDeps) {}

  beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(CASE_UPLOAD, userId, file);
  }

  // Freezes the job's money and gives the artisan 24 hours to respond.
  async openDispute(
    customerId: string,
    input: { jobId: string; reason: DisputeReason; description: string; files: string[] },
  ): Promise<Case> {
    const { db, cases, jobs, clock } = this.deps;
    if (input.files.length > MAX_CASE_FILES) throw tooManyFiles();
    return db.transaction(async () => {
      if (await cases.openDisputeFor(input.jobId)) throw caseExists();
      const job = await jobs.freeze(customerId, input.jobId);
      const now = clock.now();
      const item = await cases.create({
        kind: 'dispute',
        jobId: job.id,
        customerId,
        providerId: job.providerId,
        status: 'awaiting_provider',
        reason: input.reason,
        description: input.description,
        amountKobo: null,
        askedBy: null,
        askedVia: null,
        respondBy: new Date(now.getTime() + RESPONSE_HOURS * 60 * 60 * 1000),
        createdAt: now,
      });
      await this.attach(item, customerId, input.files);
      await this.log(item, 'customer', customerId, 'dispute_opened', input.description);
      await this.announce(item);
      return item;
    });
  }

  // A private report that someone asked the customer for money outside AskMico. The job carries on.
  async reportExtraMoney(
    customerId: string,
    input: {
      jobId: string;
      askedBy: string;
      amountKobo: Kobo;
      askedVia: AskedVia;
      details: string;
      files: string[];
    },
  ): Promise<Case> {
    const { db, cases, jobs, clock } = this.deps;
    if (input.files.length > MAX_CASE_FILES) throw tooManyFiles();
    const job = await jobs.get(input.jobId);
    if (job?.customerId !== customerId) throw new NotFoundError('Job');
    return db.transaction(async () => {
      const item = await cases.create({
        kind: 'extra_money',
        jobId: job.id,
        customerId,
        providerId: job.providerId,
        status: 'under_review',
        reason: 'asked_for_extra_money',
        description: input.details,
        amountKobo: input.amountKobo,
        askedBy: input.askedBy,
        askedVia: input.askedVia,
        respondBy: null,
        createdAt: clock.now(),
      });
      await this.attach(item, customerId, input.files);
      await this.log(item, 'customer', customerId, 'report_sent', input.details);
      await this.announce(item);
      return item;
    });
  }

  async respond(
    providerId: string,
    caseId: string,
    input: { response: string; files: string[] },
  ): Promise<Case> {
    const { db, cases, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lockFor(providerId, caseId, 'provider');
      if (item.status === 'resolved') throw caseClosed();
      if (item.providerResponse) throw alreadyResponded();
      await this.attach(item, providerId, input.files);
      const updated = await cases.update(
        caseId,
        { status: 'under_review', providerResponse: input.response, respondedAt: clock.now() },
        clock.now(),
      );
      await this.log(item, 'provider', providerId, 'provider_responded', input.response);
      return updated;
    });
  }

  // Either side adds more detail or evidence while the case is open.
  async addUpdate(userId: string, caseId: string, input: { note: string; files: string[] }): Promise<Case> {
    return this.deps.db.transaction(async () => {
      const item = await this.lockFor(userId, caseId, 'customer', 'provider');
      if (item.status === 'resolved') throw caseClosed();
      await this.attach(item, userId, input.files);
      await this.log(item, visibleTo(item, userId)!, userId, 'update', input.note);
      return item;
    });
  }

  // An admin's note on the case, such as having called the artisan.
  async adminNote(adminId: string, caseId: string, note: string): Promise<Case> {
    return this.deps.db.transaction(async () => {
      const item = await this.deps.cases.lock(caseId);
      if (!item) throw new NotFoundError('Case');
      await this.log(item, 'admin', adminId, 'admin_note', note);
      return item;
    });
  }

  // AskMico's decision. For a dispute it also moves the job's money; the decision and the amounts are signed.
  async decide(
    adminId: string,
    caseId: string,
    input: { outcome: CaseOutcome; providerKobo?: Kobo; note: string },
  ): Promise<Case> {
    const { db, cases, jobs, signer, events, clock } = this.deps;
    return db.transaction(async () => {
      const item = await cases.lock(caseId);
      if (!item) throw new NotFoundError('Case');
      if (item.status === 'resolved') throw caseClosed();
      const allowed: readonly CaseOutcome[] = item.kind === 'dispute' ? DISPUTE_OUTCOMES : REPORT_OUTCOMES;
      if (!allowed.includes(input.outcome)) throw wrongOutcome();
      if (item.status === 'awaiting_provider') throw caseNotReady();

      let money: { providerKobo: Kobo; customerKobo: Kobo } | null = null;
      if (item.kind === 'dispute') {
        money = await jobs.settleDispute(item.jobId, {
          outcome: input.outcome as (typeof DISPUTE_OUTCOMES)[number],
          providerKobo: input.providerKobo,
          adminId,
        });
      }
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
          decidedBy: adminId,
          decidedAt,
          record,
          signature: signer.sign(record),
        },
        decidedAt,
      );
      await this.log(item, 'admin', adminId, 'decided', input.note);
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

  async get(userId: string, caseId: string): Promise<{ item: Case; party: CaseActor }> {
    const item = await this.deps.cases.find(caseId);
    const party = item ? visibleTo(item, userId) : null;
    if (!item || !party) throw new NotFoundError('Case');
    return { item, party };
  }

  async getForAdmin(caseId: string): Promise<Case> {
    const item = await this.deps.cases.find(caseId);
    if (!item) throw new NotFoundError('Case');
    return item;
  }

  list(userId: string, party: 'customer' | 'provider'): Promise<Case[]> {
    return party === 'customer'
      ? this.deps.cases.list({ customerId: userId })
      : this.deps.cases.list({ providerId: userId, kinds: ['dispute'] });
  }

  listForAdmin(filter: {
    kind?: 'dispute' | 'extra_money';
    status?: 'awaiting_provider' | 'under_review' | 'resolved';
  }) {
    return this.deps.cases.list({
      kinds: filter.kind ? [filter.kind] : undefined,
      statuses: filter.status ? [filter.status] : undefined,
    });
  }

  // Moves disputes whose artisan didn't respond in time to AskMico.
  async sweep(): Promise<void> {
    const { db, cases, clock } = this.deps;
    for (const caseId of await cases.overdue(clock.now(), 50)) {
      await db.transaction(async () => {
        const item = await cases.lock(caseId);
        if (item?.status !== 'awaiting_provider') return;
        await cases.update(caseId, { status: 'under_review' }, clock.now());
        await this.log(item, 'system', null, 'provider_did_not_respond', null);
      });
    }
  }

  private async lockFor(userId: string, caseId: string, ...parties: CaseActor[]): Promise<Case> {
    const item = await this.deps.cases.lock(caseId);
    const party = item ? visibleTo(item, userId) : null;
    if (!item || !party || !parties.includes(party)) throw new NotFoundError('Case');
    return item;
  }

  private async attach(item: Case, userId: string, keys: string[]): Promise<void> {
    const { uploads, cases, clock } = this.deps;
    const files = await Promise.all(keys.map((key) => uploads.confirm(CASE_UPLOAD, userId, key)));
    await cases.addFiles(
      files.map((file) => ({
        caseId: item.id,
        uploadedBy: userId,
        key: file.key,
        contentType: file.contentType,
        size: file.size,
        createdAt: clock.now(),
      })),
    );
  }

  private log(item: Case, actor: CaseActor, actorId: string | null, type: string, note: string | null) {
    return this.deps.cases.addEvent({
      caseId: item.id,
      actor,
      actorId,
      type,
      note,
      createdAt: this.deps.clock.now(),
    });
  }

  private announce(item: Case) {
    return this.deps.events.publish('disputes.opened', {
      caseId: item.id,
      kind: item.kind,
      jobId: item.jobId,
      customerId: item.customerId,
      providerId: item.providerId,
    });
  }
}
