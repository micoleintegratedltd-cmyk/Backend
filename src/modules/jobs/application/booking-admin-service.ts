import { newId, NotFoundError } from '../../../shared/kernel/index.js';
import {
  adminCancelNotAllowed,
  alreadyEscalated,
  alreadyPaused,
  notActive,
  notEscalated,
  notPaused,
} from '../domain/errors.js';
import {
  ACTIVE_STATUSES,
  CONFIRM_WINDOW_HOURS,
  FARE_CANCEL,
  FREE_CANCEL,
  isPaused,
  PAID_STATUSES,
  type Job,
} from '../domain/job.js';
import type { JobAdminNote } from '../domain/repositories.js';
import type { JobSteps, JobsContext } from './context.js';

export type AdminJobNote = JobAdminNote & { authorName: string | null };

// What admins can do on a booking: keep notes on it, escalate it for a closer look, pause it, and cancel it.
// Every escalation, pause and cancellation is signed and kept in the decision log.
export class BookingAdminService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  async addNote(adminId: string, jobId: string, body: string): Promise<AdminJobNote> {
    await this.find(jobId);
    const note = { id: newId(), jobId, authorId: adminId, body, createdAt: this.ctx.clock.now() };
    await this.ctx.notes.add(note);
    const author = await this.ctx.identity.getUser(adminId);
    return { ...note, authorName: author?.fullName ?? null };
  }

  // Newest first, with each author's name.
  async notes(jobId: string): Promise<AdminJobNote[]> {
    await this.find(jobId);
    const notes = await this.ctx.notes.list(jobId, 100);
    const authors = await Promise.all(
      [...new Set(notes.map((note) => note.authorId))].map((id) => this.ctx.identity.getUser(id)),
    );
    const names = new Map(authors.flatMap((user) => (user ? [[user.id, user.fullName] as const] : [])));
    return notes.map((note) => ({ ...note, authorName: names.get(note.authorId) ?? null }));
  }

  // Flags the booking so it shows in the escalated list. The customer and provider aren't told.
  async escalate(adminId: string, jobId: string, reason: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const job = await this.lock(jobId);
      if (job.escalatedAt) throw alreadyEscalated();
      await this.record(adminId, job, 'jobs.booking_escalated', { reason });
      return this.steps.update(job, {
        escalatedAt: this.ctx.clock.now(),
        escalatedBy: adminId,
        escalationReason: reason,
      });
    });
  }

  async clearEscalation(adminId: string, jobId: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const job = await this.lock(jobId);
      if (!job.escalatedAt) throw notEscalated();
      await this.record(adminId, job, 'jobs.escalation_cleared', { reason: job.escalationReason });
      return this.steps.update(job, { escalatedAt: null, escalatedBy: null, escalationReason: null });
    });
  }

  // Stops the job where it is: neither side can move it on and escrow stays held, so nothing is paid out
  // automatically. Both sides are told it is paused, but not why.
  async pause(adminId: string, jobId: string, reason: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const job = await this.lock(jobId);
      if (!ACTIVE_STATUSES.includes(job.status)) throw notActive();
      if (isPaused(job)) throw alreadyPaused();
      await this.record(adminId, job, 'jobs.booking_paused', { reason });
      const paused = await this.steps.update(job, {
        pausedAt: this.ctx.clock.now(),
        pausedBy: adminId,
        pauseReason: reason,
      });
      await this.steps.log(paused, { actor: 'admin', actorId: adminId, type: 'paused_by_askmico' });
      return paused;
    });
  }

  // Lets the job carry on from where it was paused. A customer waiting to confirm finished work gets their
  // full confirmation window again.
  async resume(adminId: string, jobId: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const job = await this.lock(jobId);
      if (!isPaused(job)) throw notPaused();
      await this.record(adminId, job, 'jobs.booking_resumed', { reason: job.pauseReason });
      const now = this.ctx.clock.now();
      const resumed = await this.steps.update(job, {
        pausedAt: null,
        pausedBy: null,
        pauseReason: null,
        ...(job.status === 'awaiting_confirmation'
          ? { confirmBy: new Date(now.getTime() + CONFIRM_WINDOW_HOURS * 60 * 60 * 1000) }
          : {}),
      });
      await this.steps.log(resumed, { actor: 'admin', actorId: adminId, type: 'resumed_by_askmico' });
      return resumed;
    });
  }

  // Cancels a booking before work starts. Everything in escrow goes back to the customer, unless admin lets
  // the artisan keep the transport fare for a visit they already made. Both sides see the reason.
  async cancel(adminId: string, jobId: string, input: { reason: string; keepFare: boolean }): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const job = await this.lock(jobId);
      if (![...FREE_CANCEL, ...FARE_CANCEL].includes(job.status)) throw adminCancelNotAllowed(job.status);

      const reference = `job:${job.id}:cancel`;
      let money: Record<string, number> = {};
      if (input.keepFare && FARE_CANCEL.includes(job.status)) {
        money = await this.steps.payFareRefundRest(job, reference);
      } else if (PAID_STATUSES.includes(job.status)) {
        money = {
          refundedKobo: await this.steps.refundAll(job, `${reference}:refund`, 'Cancelled by AskMico'),
        };
      }
      await this.record(adminId, job, 'jobs.booking_cancelled', { reason: input.reason, ...money });
      const closed = await this.steps.close(job, 'admin', input.reason);
      await this.steps.log(closed, {
        actor: 'admin',
        actorId: adminId,
        type: 'cancelled_by_askmico',
        data: { reason: input.reason, ...money },
      });
      return closed;
    });
  }

  private async find(jobId: string): Promise<Job> {
    const job = await this.ctx.jobs.find(jobId);
    if (!job) throw new NotFoundError('Job');
    return job;
  }

  private async lock(jobId: string): Promise<Job> {
    const job = await this.ctx.jobs.lock(jobId);
    if (!job) throw new NotFoundError('Job');
    return job;
  }

  private record(adminId: string, job: Job, action: string, details: Record<string, unknown>) {
    return this.ctx.decisions.record({ adminId, action, subjectType: 'job', subjectId: job.id, details });
  }
}
