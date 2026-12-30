import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { PaymentsApi } from '../../payments/index.js';
import type { ProjectsApi } from '../../projects/index.js';
import type { SubscriptionsApi } from '../../subscriptions/index.js';
import { jobPaused, wrongStage } from '../domain/errors.js';
import { isPaused, partyOf, type Job, type JobStatus, type Party } from '../domain/job.js';
import type {
  ActivityInput,
  ChangeRepository,
  EarlyPayoutRepository,
  JobChanges,
  JobNoteRepository,
  JobRepository,
  QuoteRepository,
  VisitRepository,
  WorkRepository,
} from '../domain/repositories.js';
import type { FilePurpose } from '../domain/work.js';

export const JOB_UPLOAD: UploadKind = {
  prefix: 'jobs/files',
  maxBytes: 20 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'video/mp4'],
};

export interface JobsContext {
  db: Database;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  identity: IdentityApi;
  catalog: CatalogApi;
  discovery: DiscoveryApi;
  projects: ProjectsApi;
  payments: PaymentsApi;
  subscriptions: SubscriptionsApi;
  decisions: DecisionLog;
  jobs: JobRepository;
  quotes: QuoteRepository;
  visits: VisitRepository;
  work: WorkRepository;
  changes: ChangeRepository;
  earlyPayouts: EarlyPayoutRepository;
  notes: JobNoteRepository;
}

// Steps every job service shares: loading a job for one side, moving it on, logging what happened, and
// moving its escrow money.
export class JobSteps {
  constructor(private readonly ctx: JobsContext) {}

  // Locks the job for an update and checks this user is on the side that's allowed to act. Nobody can act on a
  // job an admin has paused.
  async lockFor(userId: string, jobId: string, ...parties: Party[]): Promise<{ job: Job; party: Party }> {
    const job = await this.ctx.jobs.lock(jobId);
    const party = job ? partyOf(job, userId) : null;
    if (!job || !party || !parties.includes(party)) throw new NotFoundError('Job');
    if (isPaused(job)) throw jobPaused();
    return { job, party };
  }

  expect(job: Job, ...statuses: JobStatus[]): void {
    if (!statuses.includes(job.status)) throw wrongStage(job.status);
  }

  update(job: Job, changes: JobChanges): Promise<Job> {
    return this.ctx.jobs.update(job.id, changes, this.ctx.clock.now());
  }

  async log(job: Job, activity: ActivityInput): Promise<void> {
    const data = activity.data ?? {};
    await this.ctx.jobs.addActivity({
      jobId: job.id,
      actor: activity.actor,
      actorId: activity.actorId,
      type: activity.type,
      data,
      createdAt: this.ctx.clock.now(),
    });
    await this.ctx.events.publish('jobs.activity', {
      jobId: job.id,
      customerId: job.customerId,
      providerId: job.providerId,
      actor: activity.actor,
      type: activity.type,
      data,
    });
  }

  // Checks each uploaded file belongs to this user and attaches it to the job.
  async attach(
    job: Job,
    userId: string,
    keys: string[],
    purpose: FilePurpose,
    links: { taskId?: string; updateId?: string; changeRequestId?: string } = {},
  ): Promise<void> {
    const { uploads, work, clock } = this.ctx;
    const files = await Promise.all(keys.map((key) => uploads.confirm(JOB_UPLOAD, userId, key)));
    await work.addFiles(
      files.map((file) => ({
        jobId: job.id,
        uploadedBy: userId,
        purpose,
        key: file.key,
        contentType: file.contentType,
        size: file.size,
        taskId: links.taskId ?? null,
        updateId: links.updateId ?? null,
        changeRequestId: links.changeRequestId ?? null,
        createdAt: clock.now(),
      })),
    );
  }

  requestPayment(job: Job, purpose: 'deposit' | 'top_up', amountKobo: Kobo) {
    return this.ctx.payments.request({
      jobId: job.id,
      payerId: job.customerId,
      purpose,
      amountKobo,
      description: purpose === 'deposit' ? job.title : `${job.title} (top-up)`,
    });
  }

  // Gives money back to the customer. With a payment id it goes back on that payment only.
  async refund(
    job: Job,
    amountKobo: Kobo,
    reference: string,
    memo: string,
    paymentId?: string,
  ): Promise<void> {
    if (amountKobo <= 0) return;
    await this.ctx.payments.refund({
      jobId: job.id,
      customerId: job.customerId,
      amountKobo,
      reference,
      memo,
      ...(paymentId ? { paymentId } : {}),
    });
  }

  async release(job: Job, amountKobo: Kobo, reference: string, memo: string): Promise<void> {
    if (amountKobo <= 0) return;
    await this.ctx.payments.release({
      jobId: job.id,
      providerId: job.providerId,
      amountKobo,
      reference,
      memo,
    });
  }

  // The job moved on before the customer answered an early payout request, so it lapses.
  async withdrawEarlyPayout(job: Job): Promise<void> {
    const open = await this.ctx.earlyPayouts.lockOpen(job.id);
    if (!open) return;
    await this.ctx.earlyPayouts.update(open.id, { status: 'withdrawn', respondedAt: this.ctx.clock.now() });
  }

  escrow(job: Job): Promise<Kobo> {
    return this.ctx.payments.escrowBalance(job.id);
  }

  // Gives everything in escrow back to the customer.
  async refundAll(job: Job, reference: string, memo: string): Promise<Kobo> {
    const held = await this.escrow(job);
    await this.refund(job, held, reference, memo);
    return held;
  }

  // The customer pulled out after the artisan travelled: the artisan keeps the transport fare and the rest
  // goes back to the customer.
  async payFareRefundRest(job: Job, reference: string): Promise<{ fareKobo: Kobo; refundedKobo: Kobo }> {
    const held = await this.escrow(job);
    const fare = Math.min(job.transportKobo ?? 0, held);
    await this.release(job, fare, `${reference}:fare`, 'Transport fare');
    await this.refund(job, held - fare, `${reference}:refund`, 'Refund');
    return { fareKobo: fare, refundedKobo: held - fare };
  }

  // Ends the job early. Any unpaid request is withdrawn, and the project can take other artisans again if
  // this one was hired.
  async close(job: Job, by: Party, reason: string): Promise<Job> {
    const { payments, projects, clock } = this.ctx;
    await payments.cancelOpen(job.id);
    await this.withdrawEarlyPayout(job);
    const closed = await this.update(job, {
      status: 'cancelled',
      cancelledAt: clock.now(),
      cancelledBy: by,
      cancelReason: reason,
      pendingTotalKobo: null,
    });
    if (job.acceptedQuoteId) await projects.reopen(job.projectId);
    return closed;
  }
}
