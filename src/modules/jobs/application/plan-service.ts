import { startInPast } from '../domain/errors.js';
import { MATERIALS_PLAN_STATUSES, START_PLAN_STATUSES, type Job, type MaterialsPlan } from '../domain/job.js';
import type { JobSteps, JobsContext } from './context.js';

// Getting ready for the work: the customer says how they are getting the materials and the provider
// says when the work will start.
export class PlanService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  async setMaterialsPlan(customerId: string, jobId: string, plan: MaterialsPlan): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
      this.steps.expect(job, ...MATERIALS_PLAN_STATUSES);
      if (job.materialsPlan === plan) return job;
      const updated = await this.steps.update(job, { materialsPlan: plan });
      await this.steps.log(job, {
        actor: 'customer',
        actorId: customerId,
        type: 'materials_plan_set',
        data: { plan },
      });
      return updated;
    });
  }

  async planStart(providerId: string, jobId: string, startsAt: Date): Promise<Job> {
    const { db, clock } = this.ctx;
    if (startsAt.getTime() <= clock.now().getTime()) throw startInPast();
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, ...START_PLAN_STATUSES);
      const updated = await this.steps.update(job, { plannedStartAt: startsAt });
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: job.plannedStartAt ? 'start_moved' : 'start_planned',
        data: { startsAt },
      });
      return updated;
    });
  }
}
