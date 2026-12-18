import { NotFoundError, type Kobo } from '../../../shared/kernel/index.js';
import { cancelNotAllowed, jobHoldsMoney } from '../domain/errors.js';
import {
  ACTIVE_STATUSES,
  JOB_STATUSES,
  PAID_STATUSES,
  partyOf,
  type Job,
  type JobStatus,
  type Party,
} from '../domain/job.js';
import type { JobSteps, JobsContext } from './context.js';

export type JobFilter = 'active' | 'completed' | 'cancelled' | 'all';

const FILTERS: Record<JobFilter, JobStatus[]> = {
  active: ACTIVE_STATUSES,
  completed: ['completed'],
  cancelled: ['cancelled'],
  all: [...JOB_STATUSES],
};

// Before the visit, the customer can walk away with all their money back.
const FREE_CANCEL: JobStatus[] = ['quoting', 'quoted', 'awaiting_payment', 'scheduling', 'visit_booked'];
// After the visit and before work starts, the artisan keeps the transport fare.
const FARE_CANCEL: JobStatus[] = ['visited', 'revised_quoted', 'awaiting_top_up', 'ready'];

// Opening jobs, finding them, cancelling them, and reacting to payments.
export class JobService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  // The provider accepts a request, which opens a job for them to quote on. A business on the Free plan uses
  // one of its monthly leads; if it has none left, nothing changes.
  async open(providerId: string, requestId: string): Promise<Job> {
    const { db, projects, jobs, clock, subscriptions } = this.ctx;
    return db.transaction(async () => {
      const { project } = await projects.acceptRequest(providerId, requestId);
      await subscriptions.takeLead(providerId);
      const job = await jobs.create(
        {
          projectId: project.id,
          requestId,
          customerId: project.customerId,
          providerId,
          title: project.title,
          categoryId: project.categoryId,
          serviceId: project.serviceId,
        },
        clock.now(),
      );
      await this.steps.log(job, { actor: 'provider', actorId: providerId, type: 'job_opened' });
      return job;
    });
  }

  async get(userId: string, jobId: string): Promise<{ job: Job; party: Party }> {
    const job = await this.ctx.jobs.find(jobId);
    const party = job ? partyOf(job, userId) : null;
    if (!job || !party) throw new NotFoundError('Job');
    return { job, party };
  }

  list(
    userId: string,
    party: 'customer' | 'provider',
    filter: JobFilter,
    projectId?: string,
  ): Promise<Job[]> {
    return this.ctx.jobs.list({
      customerId: party === 'customer' ? userId : undefined,
      providerId: party === 'provider' ? userId : undefined,
      projectId,
      statuses: FILTERS[filter],
    });
  }

  // Either side can pull out before work starts. Who gets the money depends on how far things got.
  // Admins look bookings up by the tail of their JB- reference, by status, or both.
  search(filter: { idSuffix?: string; status?: JobStatus }): Promise<Job[]> {
    return this.ctx.jobs.search({
      idSuffix: filter.idSuffix,
      statuses: filter.status ? [filter.status] : undefined,
      limit: 50,
    });
  }

  async forAdmin(jobId: string): Promise<Job> {
    const job = await this.ctx.jobs.find(jobId);
    if (!job) throw new NotFoundError('Job');
    return job;
  }

  async cancel(userId: string, jobId: string, reason: string | null): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job, party } = await this.steps.lockFor(userId, jobId, 'customer', 'provider');
      const by = party === 'customer' ? 'customer' : 'provider';
      if (![...FREE_CANCEL, ...FARE_CANCEL].includes(job.status)) throw cancelNotAllowed();

      const reference = `job:${job.id}:cancel`;
      let money: Record<string, number> = {};
      if (by === 'customer' && FARE_CANCEL.includes(job.status)) {
        money = await this.steps.payFareRefundRest(job, reference);
      } else if (PAID_STATUSES.includes(job.status)) {
        money = { refundedKobo: await this.steps.refundAll(job, `${reference}:refund`, 'Job cancelled') };
      }
      const closed = await this.steps.close(job, by, reason ?? `cancelled_by_${by}`);
      await this.steps.log(closed, {
        actor: by,
        actorId: userId,
        type: 'job_cancelled',
        data: { reason, ...money },
      });
      return closed;
    });
  }

  // A payment reached escrow: the deposit moves the job to booking the visit, and a top-up lets it carry on.
  async paymentReceived(input: {
    jobId: string;
    paymentId: string;
    purpose: 'deposit' | 'top_up';
    amountKobo: Kobo;
  }): Promise<void> {
    const { db, jobs, changes } = this.ctx;
    await db.transaction(async () => {
      const job = await jobs.lock(input.jobId);
      if (!job) return;
      const log = (type: string) =>
        this.steps.log(job, {
          actor: 'customer',
          actorId: job.customerId,
          type,
          data: { purpose: input.purpose },
        });

      if (input.purpose === 'deposit' && job.status === 'awaiting_payment') {
        await this.steps.update(job, { status: 'scheduling' });
        return log('payment_received');
      }
      if (input.purpose === 'top_up' && job.status === 'awaiting_top_up') {
        const change = await changes.open(job.id);
        if (change?.status === 'awaiting_top_up') {
          await changes.update(change.id, { status: 'applied' });
          await this.steps.update(job, {
            status: 'in_progress',
            agreedTotalKobo: change.newTotalKobo,
            pendingTotalKobo: null,
          });
        } else {
          await this.steps.update(job, {
            status: 'ready',
            agreedTotalKobo: job.pendingTotalKobo,
            pendingTotalKobo: null,
          });
        }
        return log('payment_received');
      }
      // Money arrived that the job no longer needs, for example on a job cancelled while the transfer was on
      // its way. It goes straight back the way it came.
      await this.steps.refund(
        job,
        input.amountKobo,
        `payment:${input.paymentId}:late`,
        'Payment after the job moved on',
        input.paymentId,
      );
      await log('late_payment_refunded');
    });
  }

  // The customer is cancelling the whole project. Jobs that haven't been paid for close with it, but a paid
  // job has to be cancelled on its own so the money is sorted out.
  async projectCancelled(projectId: string): Promise<void> {
    const open = await this.ctx.jobs.list({ projectId, statuses: ACTIVE_STATUSES });
    if (open.some((job) => PAID_STATUSES.includes(job.status))) throw jobHoldsMoney();
    for (const job of open) {
      const locked = (await this.ctx.jobs.lock(job.id))!;
      const closed = await this.steps.close(locked, 'customer', 'project_cancelled');
      await this.steps.log(closed, { actor: 'customer', actorId: job.customerId, type: 'job_cancelled' });
    }
  }
}
