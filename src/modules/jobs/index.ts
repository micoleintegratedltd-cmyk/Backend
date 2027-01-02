import type { RouteMount } from '../../container.js';
import type { Kobo } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createJobsServices, type JobsDependencies } from './application/services.js';
import { adminJobRoutes, jobRoutes } from './http/routes.js';
import { ACTIVE_STATUSES, isPaused, type DisputeOutcome, type Job, type TeamMember } from './domain/job.js';
import type { PresignedUpload } from '../../shared/storage/index.js';
import { toWorkView } from './application/work-view.js';
import type { ProviderJobStats } from './domain/repositories.js';
import './domain/events.js';

export { JOB_UPLOAD } from './application/context.js';

export type { JobStatus, Party, DisputeOutcome, TeamMember } from './domain/job.js';
export type WorkView = Awaited<ReturnType<typeof toWorkView>>;
export type { ProviderJobStats } from './domain/repositories.js';

export type JobSummary = Pick<
  Job,
  | 'id'
  | 'projectId'
  | 'customerId'
  | 'providerId'
  | 'title'
  | 'status'
  | 'agreedTotalKobo'
  | 'transportKobo'
  | 'completedAt'
  | 'categoryId'
  | 'visitStartsAt'
> & { paused: boolean };

// What other modules can ask the jobs module for.
export interface JobsApi {
  get(jobId: string): Promise<JobSummary | null>;
  // The job a provider took on for a project, if any.
  findForProject(projectId: string, providerId: string): Promise<JobSummary | null>;
  // The customer raised a dispute: the job stops and its money stays in escrow.
  freeze(userId: string, jobId: string): Promise<JobSummary>;
  unfreeze(jobId: string, actor: { party: 'customer' | 'provider'; userId: string }): Promise<JobSummary>;
  // Splits the job's escrow the way AskMico decided.
  settleDispute(
    jobId: string,
    decision: { outcome: DisputeOutcome; providerKobo?: Kobo; adminId: string },
  ): Promise<{ providerKobo: Kobo; customerKobo: Kobo }>;
  // Admin stops the job while something is looked into, so escrow stays held; resume lets it carry on.
  pause(adminId: string, jobId: string, reason: string): Promise<JobSummary>;
  resume(adminId: string, jobId: string): Promise<JobSummary>;
  // First quotes sent and won, and jobs finished, since the date. For the business reports.
  providerStats(providerId: string, since: Date): Promise<ProviderJobStats>;
  // Jobs the user is on as customer or provider, and how many are not yet completed or cancelled.
  bookingCounts(userId: string): Promise<{ total: number; active: number }>;
  // The provider's jobs that are under way, or finished (optionally within a window), newest first.
  providerJobs(
    providerId: string,
    filter: { state: 'active' | 'completed'; completedFrom?: Date; completedTo?: Date },
  ): Promise<JobSummary[]>;
  // For agency staff. The agencies module checks the person is on the job and allowed first; each call acts
  // as the agency that owns the job.
  workView(jobId: string): Promise<WorkView | null>;
  setTeam(jobId: string, team: TeamMember[]): Promise<void>;
  beginUpload(
    providerId: string,
    jobId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload>;
  checkIn(providerId: string, jobId: string): Promise<void>;
  setTasks(
    providerId: string,
    jobId: string,
    tasks: { title: string; estimateMinutes: number | null }[],
  ): Promise<void>;
  start(providerId: string, jobId: string): Promise<void>;
  tickTask(
    providerId: string,
    jobId: string,
    taskId: string,
    input: { done: boolean; note: string | null; photo: string | null },
  ): Promise<void>;
  postUpdate(providerId: string, jobId: string, input: { note: string; photos: string[] }): Promise<void>;
  complete(
    providerId: string,
    jobId: string,
    input: { note: string | null; photos: string[] },
  ): Promise<void>;
}

const summary = (job: Job): JobSummary => ({
  id: job.id,
  projectId: job.projectId,
  customerId: job.customerId,
  providerId: job.providerId,
  title: job.title,
  status: job.status,
  agreedTotalKobo: job.agreedTotalKobo,
  transportKobo: job.transportKobo,
  completedAt: job.completedAt,
  categoryId: job.categoryId,
  visitStartsAt: job.visitStartsAt,
  paused: isPaused(job),
});

export interface JobsModule {
  routes: RouteMount[];
  api: JobsApi;
  // Pays artisans whose customers didn't confirm or dispute finished work in time. Runs on a timer.
  sweep(): Promise<void>;
}

export function createJobsModule(deps: JobsDependencies & { guards: AuthGuards }): JobsModule {
  const services = createJobsServices(deps);

  deps.events.subscribe('payments.payment_received', ({ jobId, paymentId, purpose, amountKobo }) =>
    services.jobs.paymentReceived({ jobId, paymentId, purpose, amountKobo }),
  );
  deps.events.subscribe('projects.cancelled', ({ projectId }) => services.jobs.projectCancelled(projectId));

  const api: JobsApi = {
    get: async (jobId) => {
      const job = await services.context.jobs.find(jobId);
      return job ? summary(job) : null;
    },
    findForProject: async (projectId, providerId) => {
      const job = await services.context.jobs.findForProject(projectId, providerId);
      return job ? summary(job) : null;
    },
    freeze: async (userId, jobId) => summary(await services.work.freeze(userId, jobId)),
    unfreeze: async (jobId, actor) => summary(await services.work.unfreeze(jobId, actor)),
    settleDispute: (jobId, decision) => services.work.settleDispute(jobId, decision),
    pause: async (adminId, jobId, reason) => summary(await services.bookings.pause(adminId, jobId, reason)),
    resume: async (adminId, jobId) => summary(await services.bookings.resume(adminId, jobId)),
    providerStats: (providerId, since) => services.context.jobs.providerStats(providerId, since),
    bookingCounts: (userId) => services.context.jobs.bookingCounts(userId),
    providerJobs: async (providerId, { state, completedFrom, completedTo }) =>
      (
        await services.context.jobs.forProvider(providerId, {
          statuses: state === 'active' ? ACTIVE_STATUSES : ['completed'],
          completedFrom,
          completedTo,
          limit: 1000,
        })
      ).map(summary),
    async workView(jobId) {
      const job = await services.context.jobs.find(jobId);
      return job ? toWorkView(services.context, job) : null;
    },
    setTeam: (jobId, team) => services.context.jobs.setTeam(jobId, team),
    beginUpload: (providerId, jobId, file) => services.work.beginUpload(providerId, jobId, file),
    checkIn: async (providerId, jobId) => {
      await services.visits.checkIn(providerId, jobId);
    },
    setTasks: async (providerId, jobId, tasks) => {
      await services.work.setTasks(providerId, jobId, tasks);
    },
    start: async (providerId, jobId) => {
      await services.work.start(providerId, jobId);
    },
    tickTask: async (providerId, jobId, taskId, input) => {
      await services.work.tick(providerId, jobId, taskId, input);
    },
    postUpdate: async (providerId, jobId, input) => {
      await services.work.postUpdate(providerId, jobId, input);
    },
    complete: async (providerId, jobId, input) => {
      await services.work.complete(providerId, jobId, input);
    },
  };

  return {
    api,
    sweep: async () => {
      await services.work.sweep();
    },
    routes: [
      { path: '/jobs', router: jobRoutes(services, deps.guards) },
      { path: '/admin/jobs', router: adminJobRoutes(services, deps.guards) },
    ],
  };
}
