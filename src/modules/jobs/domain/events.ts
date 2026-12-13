import type { Party } from './job.js';

declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Something happened on a job. Notifications and the timeline are built from these.
    'jobs.activity': {
      jobId: string;
      customerId: string;
      providerId: string;
      actor: Party;
      type: string;
      data: Record<string, unknown>;
    };
    // The customer confirmed the work, or the confirmation window ran out, and the artisan was paid.
    'jobs.completed': { jobId: string; projectId: string; customerId: string; providerId: string };
  }
}

export {};
