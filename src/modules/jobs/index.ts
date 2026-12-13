import type { RouteMount } from '../../container.js';
import type { AuthGuards } from '../identity/index.js';
import { createJobsServices, type JobsDependencies } from './application/services.js';
import { adminJobRoutes, jobRoutes } from './http/routes.js';
import './domain/events.js';

export type { JobStatus, Party } from './domain/job.js';

export interface JobsModule {
  routes: RouteMount[];
  // Pays artisans whose customers didn't confirm or dispute finished work in time. Runs on a timer.
  sweep(): Promise<void>;
}

export function createJobsModule(deps: JobsDependencies & { guards: AuthGuards }): JobsModule {
  const services = createJobsServices(deps);

  deps.events.subscribe('payments.payment_received', ({ jobId, paymentId, purpose }) =>
    services.jobs.paymentReceived({ jobId, paymentId, purpose }),
  );
  deps.events.subscribe('projects.cancelled', ({ projectId }) => services.jobs.projectCancelled(projectId));

  return {
    sweep: async () => {
      await services.work.sweep();
    },
    routes: [
      { path: '/jobs', router: jobRoutes(services, deps.guards) },
      { path: '/admin/jobs', router: adminJobRoutes(services, deps.guards) },
    ],
  };
}
