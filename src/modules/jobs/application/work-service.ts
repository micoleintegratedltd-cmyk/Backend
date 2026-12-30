import { NotFoundError, type Kobo } from '../../../shared/kernel/index.js';
import type { PresignedUpload } from '../../../shared/storage/index.js';
import {
  changeOpen,
  photosRequired,
  splitTooLarge,
  tasksRequired,
  tasksUnfinished,
} from '../domain/errors.js';
import type { ActivityInput } from '../domain/repositories.js';
import { CONFIRM_WINDOW_HOURS, type DisputeOutcome, type Job, type Party } from '../domain/job.js';
import type { JobTask, JobUpdate } from '../domain/work.js';
import { JOB_UPLOAD, type JobSteps, type JobsContext } from './context.js';

// Doing the work: the artisan's task list, progress updates and photos, finishing, and the customer
// confirming so the artisan gets paid.
export class WorkService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  async beginUpload(
    userId: string,
    jobId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    const job = await this.ctx.jobs.find(jobId);
    if (job?.customerId !== userId && job?.providerId !== userId) throw new NotFoundError('Job');
    return this.ctx.uploads.begin(JOB_UPLOAD, userId, file);
  }

  // The artisan's plan for the job. It can be rewritten until work starts.
  async setTasks(
    providerId: string,
    jobId: string,
    tasks: { title: string; estimateMinutes: number | null }[],
  ): Promise<JobTask[]> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'ready');
      const saved = await this.ctx.work.replaceTasks(jobId, tasks, this.ctx.clock.now());
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: 'tasks_set',
        data: { count: saved.length },
      });
      return saved;
    });
  }

  async start(providerId: string, jobId: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'ready');
      if ((await this.ctx.work.tasks(jobId)).length === 0) throw tasksRequired();
      const started = await this.steps.update(job, {
        status: 'in_progress',
        startedAt: this.ctx.clock.now(),
      });
      await this.steps.log(job, { actor: 'provider', actorId: providerId, type: 'work_started' });
      return started;
    });
  }

  async tick(
    providerId: string,
    jobId: string,
    taskId: string,
    input: { done: boolean; note: string | null; photo: string | null },
  ): Promise<JobTask> {
    const { db, work, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'in_progress');
      const tasks = await work.tasks(jobId);
      const task = tasks.find((item) => item.id === taskId);
      if (!task) throw new NotFoundError('Task');
      if (input.photo) await this.steps.attach(job, providerId, [input.photo], 'task_photo', { taskId });
      const updated = await work.updateTask(taskId, {
        doneAt: input.done ? (task.doneAt ?? clock.now()) : null,
        note: input.note ?? task.note,
      });
      const done = tasks.filter((item) => (item.id === taskId ? input.done : item.doneAt)).length;
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: input.done ? 'task_done' : 'task_reopened',
        data: { taskId, title: task.title, done, total: tasks.length },
      });
      return updated;
    });
  }

  async postUpdate(
    providerId: string,
    jobId: string,
    input: { note: string; photos: string[] },
  ): Promise<JobUpdate> {
    const { db, work, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'in_progress');
      const update = await work.addUpdate({
        jobId,
        authorId: providerId,
        note: input.note,
        createdAt: clock.now(),
      });
      await this.steps.attach(job, providerId, input.photos, 'progress_photo', { updateId: update.id });
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: 'progress_update',
        data: { updateId: update.id, photos: input.photos.length },
      });
      return update;
    });
  }

  // The artisan says the work is done and shows it. The customer then has 24 hours to confirm or dispute.
  async complete(
    providerId: string,
    jobId: string,
    input: { note: string | null; photos: string[] },
  ): Promise<Job> {
    const { db, work, changes, clock } = this.ctx;
    if (input.photos.length === 0) throw photosRequired();
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'in_progress');
      if ((await work.tasks(jobId)).some((task) => !task.doneAt)) throw tasksUnfinished();
      if (await changes.open(jobId)) throw changeOpen();
      await this.steps.attach(job, providerId, input.photos, 'completion_photo');
      await this.steps.withdrawEarlyPayout(job);
      const now = clock.now();
      const updated = await this.steps.update(job, {
        status: 'awaiting_confirmation',
        completionRequestedAt: now,
        completionNote: input.note,
        confirmBy: new Date(now.getTime() + CONFIRM_WINDOW_HOURS * 60 * 60 * 1000),
      });
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: 'completion_requested',
        data: { confirmBy: updated.confirmBy },
      });
      return updated;
    });
  }

  async confirm(customerId: string, jobId: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
      this.steps.expect(job, 'awaiting_confirmation');
      return this.finish(job, 'customer', customerId);
    });
  }

  // The customer raised a dispute. The money stays in escrow, and any open change or payment request is
  // dropped, until AskMico decides.
  // Either side can raise a dispute: the job's money is held and anything waiting on it is dropped.
  async freeze(userId: string, jobId: string): Promise<Job> {
    const { db, changes, payments } = this.ctx;
    return db.transaction(async () => {
      const { job, party } = await this.steps.lockFor(userId, jobId, 'customer', 'provider');
      this.steps.expect(job, 'in_progress', 'awaiting_confirmation');
      const open = await changes.open(jobId);
      if (open) await changes.update(open.id, { status: 'withdrawn' });
      await payments.cancelOpen(jobId);
      await this.steps.withdrawEarlyPayout(job);
      const disputed = await this.steps.update(job, { status: 'disputed', confirmBy: null });
      await this.steps.log(job, { actor: party, actorId: userId, type: 'dispute_raised' });
      return disputed;
    });
  }

  // A withdrawn dispute puts the job back where it was. Finished work goes back to the customer to confirm,
  // with a fresh confirmation window.
  async unfreeze(jobId: string, actor: { party: 'customer' | 'provider'; userId: string }): Promise<Job> {
    const { db, jobs, clock } = this.ctx;
    return db.transaction(async () => {
      const job = await jobs.lock(jobId);
      if (!job) throw new NotFoundError('Job');
      this.steps.expect(job, 'disputed');
      const now = clock.now();
      const resumed = await this.steps.update(
        job,
        job.completionRequestedAt
          ? {
              status: 'awaiting_confirmation',
              confirmBy: new Date(now.getTime() + CONFIRM_WINDOW_HOURS * 60 * 60 * 1000),
            }
          : { status: 'in_progress' },
      );
      await this.steps.log(job, { actor: actor.party, actorId: actor.userId, type: 'dispute_withdrawn' });
      return resumed;
    });
  }

  // Carries out AskMico's decision on a dispute. Releasing or splitting the money completes the job; a
  // refund minus the transport fare cancels it.
  async settleDispute(
    jobId: string,
    decision: { outcome: DisputeOutcome; providerKobo?: Kobo; adminId: string },
  ): Promise<{ providerKobo: Kobo; customerKobo: Kobo }> {
    const { db, jobs } = this.ctx;
    return db.transaction(async () => {
      const job = await jobs.lock(jobId);
      if (!job) throw new NotFoundError('Job');
      this.steps.expect(job, 'disputed');
      const held = await this.steps.escrow(job);
      const providerKobo =
        decision.outcome === 'release'
          ? held
          : decision.outcome === 'refund_minus_fare'
            ? Math.min(job.transportKobo ?? 0, held)
            : (decision.providerKobo ?? 0);
      if (providerKobo < 0 || providerKobo > held) throw splitTooLarge(held);
      const customerKobo = held - providerKobo;
      const reference = `job:${job.id}:dispute`;
      await this.steps.release(job, providerKobo, `${reference}:release`, 'Dispute decision');
      await this.steps.refund(job, customerKobo, `${reference}:refund`, 'Dispute decision');
      const data = { outcome: decision.outcome, providerKobo, customerKobo };
      if (decision.outcome === 'refund_minus_fare') {
        const closed = await this.steps.close(job, 'admin', 'dispute_refund');
        await this.steps.log(closed, {
          actor: 'admin',
          actorId: decision.adminId,
          type: 'dispute_settled',
          data,
        });
      } else {
        await this.close(job, { actor: 'admin', actorId: decision.adminId, type: 'dispute_settled', data });
      }
      return { providerKobo, customerKobo };
    });
  }

  // Pays the artisan for jobs the customer didn't confirm or dispute in time.
  async sweep(): Promise<number> {
    const { db, jobs, clock } = this.ctx;
    let released = 0;
    for (const jobId of await jobs.dueForRelease(clock.now(), 50)) {
      await db.transaction(async () => {
        const job = await jobs.lock(jobId);
        if (job?.status !== 'awaiting_confirmation' || !job.confirmBy || job.pausedAt) return;
        if (job.confirmBy.getTime() > clock.now().getTime()) return;
        await this.finish(job, 'system', null);
        released += 1;
      });
    }
    return released;
  }

  // Releases everything left in escrow to the artisan and closes the job and the project.
  private async finish(job: Job, actor: Party, actorId: string | null): Promise<Job> {
    const held = await this.steps.escrow(job);
    await this.steps.release(job, held, `job:${job.id}:release`, 'Job completed');
    return this.close(job, {
      actor,
      actorId,
      type: actor === 'system' ? 'auto_released' : 'job_confirmed',
      data: { releasedKobo: held },
    });
  }

  // Marks the job and its project completed once the money has been moved.
  private async close(job: Job, activity: ActivityInput): Promise<Job> {
    const { projects, events, clock } = this.ctx;
    const completed = await this.steps.update(job, {
      status: 'completed',
      completedAt: clock.now(),
      confirmBy: null,
    });
    await projects.markCompleted(job.projectId);
    await this.steps.log(job, activity);
    await events.publish('jobs.completed', {
      jobId: job.id,
      projectId: job.projectId,
      customerId: job.customerId,
      providerId: job.providerId,
    });
    return completed;
  }
}
