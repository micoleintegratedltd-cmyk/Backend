import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { JobsApi } from '../../jobs/index.js';
import {
  AWAITING_RESPONSE,
  DISPUTE_REASONS,
  isClosed,
  MAX_CASE_FILES,
  PROVIDER_DISPUTE_REASONS,
  respondentOf,
  RESPONSE_HOURS,
  visibleTo,
  type AskedVia,
  type Case,
  type CaseActor,
  type CaseParty,
} from '../domain/case.js';
import {
  alreadyResponded,
  caseClosed,
  caseExists,
  notYourCase,
  tooManyFiles,
  wrongReason,
} from '../domain/errors.js';
import type { CaseRepository } from '../domain/repositories.js';
import { logCase } from './case-log.js';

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
  events: EventBus;
  clock: Clock;
}

// The customer's and provider's side of disputes about a job's work, and of private reports of artisans
// asking for money outside AskMico. AskMico's side is in CaseAdminService.
export class CaseService {
  constructor(private readonly deps: CaseServiceDeps) {}

  beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.deps.uploads.begin(CASE_UPLOAD, userId, file);
  }

  // Either side can raise a dispute. It freezes the job's money and gives the other side 24 hours to respond.
  async openDispute(
    userId: string,
    party: CaseParty,
    input: { jobId: string; reason: string; description: string; files: string[] },
  ): Promise<Case> {
    const { db, cases, jobs, clock } = this.deps;
    if (input.files.length > MAX_CASE_FILES) throw tooManyFiles();
    const reasons: readonly string[] = party === 'customer' ? DISPUTE_REASONS : PROVIDER_DISPUTE_REASONS;
    if (!reasons.includes(input.reason)) throw wrongReason();
    return db.transaction(async () => {
      if (await cases.openDisputeFor(input.jobId)) throw caseExists();
      const job = await jobs.freeze(userId, input.jobId);
      const raisedBy = job.customerId === userId ? 'customer' : 'provider';
      if (raisedBy !== party) throw wrongReason();
      const now = clock.now();
      const item = await cases.create({
        kind: 'dispute',
        jobId: job.id,
        customerId: job.customerId,
        providerId: job.providerId,
        status: party === 'customer' ? 'awaiting_provider' : 'awaiting_customer',
        openedBy: party,
        reason: input.reason,
        description: input.description,
        amountKobo: null,
        askedBy: null,
        askedVia: null,
        respondBy: new Date(now.getTime() + RESPONSE_HOURS * 60 * 60 * 1000),
        createdAt: now,
      });
      await this.attach(item, userId, input.files);
      await this.log(item, party, userId, 'dispute_opened', input.description);
      await this.announce(item);
      return item;
    });
  }

  // Whoever raised a case can take it back until AskMico decides. A withdrawn dispute unfreezes the job.
  async withdraw(userId: string, caseId: string, note: string | null): Promise<Case> {
    const { db, cases, jobs, events, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lockFor(userId, caseId, 'customer', 'provider');
      if (visibleTo(item, userId) !== item.openedBy) throw notYourCase();
      if (isClosed(item.status)) throw caseClosed();
      if (item.kind === 'dispute') await jobs.unfreeze(item.jobId, { party: item.openedBy, userId });
      const withdrawn = await cases.update(caseId, { status: 'withdrawn' }, clock.now());
      await this.log(item, item.openedBy, userId, 'withdrawn', note);
      await events.publish('disputes.withdrawn', {
        caseId,
        kind: item.kind,
        jobId: item.jobId,
        customerId: item.customerId,
        providerId: item.providerId,
        openedBy: item.openedBy,
      });
      return withdrawn;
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
        openedBy: 'customer',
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

  // The side that didn't raise the dispute gives their account.
  async respond(userId: string, caseId: string, input: { response: string; files: string[] }): Promise<Case> {
    const { db, cases, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lockFor(userId, caseId, 'customer', 'provider');
      if (item.kind !== 'dispute' || visibleTo(item, userId) !== respondentOf(item))
        throw new NotFoundError('Case');
      if (isClosed(item.status)) throw caseClosed();
      if (item.providerResponse) throw alreadyResponded();
      await this.attach(item, userId, input.files);
      await cases.answerEvidenceRequests(caseId, respondentOf(item), clock.now());
      const updated = await cases.update(
        caseId,
        { status: 'under_review', providerResponse: input.response, respondedAt: clock.now() },
        clock.now(),
      );
      await this.log(item, respondentOf(item), userId, `${respondentOf(item)}_responded`, input.response);
      return updated;
    });
  }

  // Either side adds more detail or evidence while the case is open. It answers any evidence AskMico asked
  // that side for.
  async addUpdate(userId: string, caseId: string, input: { note: string; files: string[] }): Promise<Case> {
    const { db, cases, clock } = this.deps;
    return db.transaction(async () => {
      const item = await this.lockFor(userId, caseId, 'customer', 'provider');
      if (isClosed(item.status)) throw caseClosed();
      const party = visibleTo(item, userId) as CaseParty;
      await this.attach(item, userId, input.files);
      await cases.answerEvidenceRequests(caseId, party, clock.now());
      await this.log(item, party, userId, 'update', input.note);
      return item;
    });
  }

  async get(userId: string, caseId: string): Promise<{ item: Case; party: CaseActor }> {
    const item = await this.deps.cases.find(caseId);
    const party = item ? visibleTo(item, userId) : null;
    if (!item || !party) throw new NotFoundError('Case');
    return { item, party };
  }

  list(userId: string, party: 'customer' | 'provider'): Promise<Case[]> {
    return party === 'customer'
      ? this.deps.cases.list({ customerId: userId })
      : this.deps.cases.list({ providerId: userId, kinds: ['dispute'] });
  }

  // Moves disputes whose artisan didn't respond in time to AskMico.
  async sweep(): Promise<void> {
    const { db, cases, clock } = this.deps;
    for (const caseId of await cases.overdue(clock.now(), 50)) {
      await db.transaction(async () => {
        const item = await cases.lock(caseId);
        if (!item || !AWAITING_RESPONSE.includes(item.status)) return;
        await cases.update(caseId, { status: 'under_review' }, clock.now());
        await this.log(item, 'system', null, `${respondentOf(item)}_did_not_respond`, null);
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
    return logCase(this.deps, item, actor, actorId, type, note);
  }

  private announce(item: Case) {
    return this.deps.events.publish('disputes.opened', {
      caseId: item.id,
      kind: item.kind,
      openedBy: item.openedBy,
      jobId: item.jobId,
      customerId: item.customerId,
      providerId: item.providerId,
    });
  }
}
