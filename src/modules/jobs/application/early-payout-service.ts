import type { Kobo } from '../../../shared/kernel/index.js';
import {
  earlyPayoutNotOnPlan,
  earlyPayoutTooLarge,
  earlyPayoutUsed,
  noEarlyPayoutRequest,
} from '../domain/errors.js';
import { maxEarlyPayout, type EarlyPayout } from '../domain/early-payout.js';
import type { JobsContext, JobSteps } from './context.js';

// Business Plus providers can ask the customer to release up to half of the escrow while the work is going
// on, usually to buy materials. Nothing moves until the customer agrees, and each job gets one early payout.
export class EarlyPayoutService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  async request(
    providerId: string,
    jobId: string,
    input: { amountKobo: Kobo; reason: string },
  ): Promise<EarlyPayout> {
    const { db, earlyPayouts, subscriptions, clock } = this.ctx;
    if (!(await subscriptions.features(providerId)).earlyPayoutRequests) throw earlyPayoutNotOnPlan();
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'in_progress');
      const past = await earlyPayouts.list(jobId);
      if (past.some((payout) => payout.status === 'requested' || payout.status === 'released')) {
        throw earlyPayoutUsed();
      }
      const max = maxEarlyPayout(await this.steps.escrow(job));
      if (input.amountKobo > max) throw earlyPayoutTooLarge(max);
      const payout = await earlyPayouts.create({ jobId, providerId, ...input, createdAt: clock.now() });
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: 'early_payout_requested',
        data: { amountKobo: input.amountKobo, reason: input.reason },
      });
      return payout;
    });
  }

  // The customer agrees: the money leaves escrow for the provider straight away.
  async accept(customerId: string, jobId: string): Promise<EarlyPayout> {
    const { db, earlyPayouts, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
      this.steps.expect(job, 'in_progress');
      const open = await earlyPayouts.lockOpen(jobId);
      if (!open) throw noEarlyPayoutRequest();
      const max = maxEarlyPayout(await this.steps.escrow(job));
      if (open.amountKobo > max) throw earlyPayoutTooLarge(max);
      await this.steps.release(job, open.amountKobo, `job:${job.id}:early:${open.id}`, 'Early payout');
      const released = await earlyPayouts.update(open.id, { status: 'released', respondedAt: clock.now() });
      await this.steps.log(job, {
        actor: 'customer',
        actorId: customerId,
        type: 'early_payout_released',
        data: { amountKobo: open.amountKobo },
      });
      return released;
    });
  }

  async decline(customerId: string, jobId: string, note: string | null): Promise<EarlyPayout> {
    const { db, earlyPayouts, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
      const open = await earlyPayouts.lockOpen(jobId);
      if (!open) throw noEarlyPayoutRequest();
      const declined = await earlyPayouts.update(open.id, {
        status: 'declined',
        declineNote: note,
        respondedAt: clock.now(),
      });
      await this.steps.log(job, {
        actor: 'customer',
        actorId: customerId,
        type: 'early_payout_declined',
        data: { amountKobo: open.amountKobo, note },
      });
      return declined;
    });
  }
}
