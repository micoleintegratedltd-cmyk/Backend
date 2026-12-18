import type { RouteMount } from '../../container.js';
import type { Kobo } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createJobsServices, type JobsDependencies } from './application/services.js';
import { adminJobRoutes, jobRoutes } from './http/routes.js';
import type { DisputeOutcome, Job } from './domain/job.js';
import type { ProviderJobStats } from './domain/repositories.js';
import './domain/events.js';

export { JOB_UPLOAD } from './application/context.js';

export type { JobStatus, Party, DisputeOutcome } from './domain/job.js';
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
>;

// What other modules can ask the jobs module for.
export interface JobsApi {
  get(jobId: string): Promise<JobSummary | null>;
  // The customer raised a dispute: the job stops and its money stays in escrow.
  freeze(customerId: string, jobId: string): Promise<JobSummary>;
  // Splits the job's escrow the way AskMico decided.
  settleDispute(
    jobId: string,
    decision: { outcome: DisputeOutcome; providerKobo?: Kobo; adminId: string },
  ): Promise<{ providerKobo: Kobo; customerKobo: Kobo }>;
  // First quotes sent and won, and jobs finished, since the date. For the business reports.
  providerStats(providerId: string, since: Date): Promise<ProviderJobStats>;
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
    freeze: async (customerId, jobId) => summary(await services.work.freeze(customerId, jobId)),
    settleDispute: (jobId, decision) => services.work.settleDispute(jobId, decision),
    providerStats: (providerId, since) => services.context.jobs.providerStats(providerId, since),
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
