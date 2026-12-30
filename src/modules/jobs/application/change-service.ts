import { ForbiddenError, NotFoundError, percentOf, type PageCursor } from '../../../shared/kernel/index.js';
import {
  changeNotOpen,
  changeOpen,
  checkInRequired,
  photosRequired,
  followUpNotAllowed,
  splitTooLarge,
} from '../domain/errors.js';
import { CHANGE_REVIEW_PERCENT, type Job, type Party } from '../domain/job.js';
import { sumCharges, type ChargeLine, type MaterialLine } from '../domain/quote.js';
import {
  extraOf,
  type ChangeDeclineReason,
  type ChangeRequest,
  type ChangeStatus,
  type HeldOutcome,
} from '../domain/work.js';
import type { JobSteps, JobsContext } from './context.js';

export interface ChangePrice {
  charges: ChargeLine[];
  materials: MaterialLine[];
  note: string | null;
}

// Changes to the agreed work once it has started. Small price rises go straight to the customer; bigger
// ones are checked by AskMico first.
export class ChangeService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  // The customer asks for extra work. The artisan prices it next.
  async ask(customerId: string, jobId: string, description: string): Promise<ChangeRequest> {
    const { db, changes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.lockWorking(customerId, jobId, 'customer');
      const change = await changes.create({
        jobId,
        initiatedBy: 'customer',
        description,
        status: 'awaiting_price',
        previousTotalKobo: job.agreedTotalKobo ?? 0,
        newTotalKobo: null,
        charges: null,
        materials: null,
        note: null,
        needsReview: false,
        createdAt: clock.now(),
      });
      await this.log(job, change, 'customer', customerId, 'change_requested');
      return change;
    });
  }

  // The artisan found something that needs more work. They have to be on site and show photos.
  async propose(
    providerId: string,
    jobId: string,
    input: ChangePrice & { description: string; photos: string[] },
  ): Promise<ChangeRequest> {
    const { db, changes, clock } = this.ctx;
    if (input.photos.length === 0) throw photosRequired();
    return db.transaction(async () => {
      const { job } = await this.lockWorking(providerId, jobId, 'provider');
      if (!job.startedAt) throw checkInRequired();
      const previous = job.agreedTotalKobo ?? 0;
      const newTotal = previous + sumCharges(input.charges);
      const status = this.priced(previous, newTotal);
      const change = await changes.create({
        jobId,
        initiatedBy: 'provider',
        description: input.description,
        status,
        previousTotalKobo: previous,
        newTotalKobo: newTotal,
        charges: input.charges,
        materials: input.materials,
        note: input.note,
        needsReview: status === 'awaiting_review',
        createdAt: clock.now(),
      });
      await this.steps.attach(job, providerId, input.photos, 'change_photo', { changeRequestId: change.id });
      await this.log(job, change, 'provider', providerId, 'change_proposed');
      return change;
    });
  }

  // The artisan prices extra work the customer asked for.
  async price(
    providerId: string,
    jobId: string,
    changeId: string,
    input: ChangePrice,
  ): Promise<ChangeRequest> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      const change = await this.lockChange(job, changeId, 'awaiting_price');
      const newTotal = change.previousTotalKobo + sumCharges(input.charges);
      const status = this.priced(change.previousTotalKobo, newTotal);
      const priced = await this.ctx.changes.update(change.id, {
        status,
        newTotalKobo: newTotal,
        charges: input.charges,
        materials: input.materials,
        note: input.note,
        needsReview: status === 'awaiting_review',
      });
      await this.log(job, priced, 'provider', providerId, 'change_priced');
      return priced;
    });
  }

  // AskMico checks a big price rise before the customer sees it.
  async review(
    adminId: string,
    changeId: string,
    input: { approve: boolean; note: string | null },
  ): Promise<ChangeRequest> {
    const { db, jobs, changes, clock, decisions } = this.ctx;
    return db.transaction(async () => {
      const change = await changes.lock(changeId);
      if (!change) throw new NotFoundError('Change');
      const job = (await jobs.lock(change.jobId))!;
      if (change.status !== 'awaiting_review') throw changeNotOpen();
      await decisions.record({
        adminId,
        action: input.approve ? 'jobs.change_approved' : 'jobs.change_rejected',
        subjectType: 'change',
        subjectId: changeId,
        details: {
          jobId: job.id,
          previousTotalKobo: change.previousTotalKobo,
          newTotalKobo: change.newTotalKobo,
          note: input.note,
        },
      });
      const reviewed = await changes.update(changeId, {
        status: input.approve ? 'awaiting_customer' : 'rejected',
        reviewedBy: adminId,
        reviewedAt: clock.now(),
        reviewNote: input.note,
      });
      await this.log(
        job,
        reviewed,
        'admin',
        adminId,
        input.approve ? 'change_review_passed' : 'change_review_failed',
      );
      return reviewed;
    });
  }

  // The customer agrees to the new price and tops up the difference. Work carries on once it's paid.
  async approve(customerId: string, jobId: string, changeId: string): Promise<ChangeRequest> {
    const { db, changes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
      const change = await this.lockChange(job, changeId, 'awaiting_customer');
      const extra = extraOf(change);
      let approved: ChangeRequest;
      if (extra > 0) {
        approved = await changes.update(changeId, { status: 'awaiting_top_up', respondedAt: clock.now() });
        await this.steps.update(job, { status: 'awaiting_top_up', pendingTotalKobo: change.newTotalKobo });
        await this.steps.requestPayment(job, 'top_up', extra);
      } else {
        approved = await changes.update(changeId, { status: 'applied', respondedAt: clock.now() });
      }
      await this.log(job, approved, 'customer', customerId, 'change_approved');
      return approved;
    });
  }

  // Declining extra work the customer asked for just leaves the job as it was. Declining a change the
  // artisan says the job needs stops the job: the artisan keeps the transport fare and the rest is refunded.
  // For a big change, the fare is held until AskMico decides who it belongs to.
  async decline(
    customerId: string,
    jobId: string,
    changeId: string,
    input: { reason: ChangeDeclineReason; note: string | null },
  ): Promise<ChangeRequest> {
    const { db, changes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
      const change = await this.lockChange(job, changeId, 'awaiting_customer');
      const answer = {
        status: 'declined' as const,
        respondedAt: clock.now(),
        declineReason: input.reason,
        declineNote: input.note,
      };

      if (change.initiatedBy === 'customer') {
        const declined = await changes.update(changeId, answer);
        await this.log(job, declined, 'customer', customerId, 'change_declined');
        return declined;
      }

      const reference = `change:${change.id}:declined`;
      let money: Record<string, number>;
      let declined: ChangeRequest;
      if (!change.needsReview) {
        money = await this.steps.payFareRefundRest(job, reference);
        declined = await changes.update(changeId, answer);
      } else {
        const held = await this.steps.escrow(job);
        const fare = Math.min(job.transportKobo ?? 0, held);
        await this.steps.refund(job, held - fare, `${reference}:refund`, 'Refund');
        money = { heldKobo: fare, refundedKobo: held - fare };
        declined = await changes.update(changeId, { ...answer, heldKobo: fare });
      }
      const closed = await this.steps.close(job, 'customer', 'change_declined');
      await this.log(closed, declined, 'customer', customerId, 'change_declined', money);
      return declined;
    });
  }

  // After the customer declines their change, the artisan can say what happened, once, with photos.
  // AskMico reads it before deciding who keeps a held fare.
  async followUp(
    providerId: string,
    jobId: string,
    changeId: string,
    input: { note: string; photos: string[] },
  ): Promise<ChangeRequest> {
    const { db, changes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      const change = await this.lockChange(job, changeId, 'declined');
      if (change.initiatedBy !== 'provider' || change.followUpAt || change.settledAt)
        throw followUpNotAllowed();
      await this.steps.attach(job, providerId, input.photos, 'change_follow_up', {
        changeRequestId: changeId,
      });
      const updated = await changes.update(changeId, { followUpNote: input.note, followUpAt: clock.now() });
      await this.log(job, updated, 'provider', providerId, 'change_follow_up', {
        photos: input.photos.length,
      });
      return updated;
    });
  }

  async withdraw(userId: string, jobId: string, changeId: string): Promise<ChangeRequest> {
    return this.ctx.db.transaction(async () => {
      const { job, party } = await this.steps.lockFor(userId, jobId, 'customer', 'provider');
      const change = await this.lockChange(
        job,
        changeId,
        'awaiting_price',
        'awaiting_review',
        'awaiting_customer',
      );
      if (change.initiatedBy !== party)
        throw new ForbiddenError('not_your_change', 'Only whoever started a change can withdraw it.');
      const withdrawn = await this.ctx.changes.update(changeId, { status: 'withdrawn' });
      await this.log(job, withdrawn, party, userId, 'change_withdrawn');
      return withdrawn;
    });
  }

  // AskMico decides who keeps a transport fare held after a big change was declined.
  // AskMico decides who gets the money held after a declined change: all to the artisan, all back to the
  // customer, or a split where the artisan keeps a visit fee and the customer gets the rest back.
  async settleHeld(
    adminId: string,
    changeId: string,
    input: { outcome: HeldOutcome; providerKobo?: number },
  ): Promise<ChangeRequest> {
    const { db, jobs, changes, clock, decisions } = this.ctx;
    return db.transaction(async () => {
      const change = await changes.lock(changeId);
      if (!change) throw new NotFoundError('Change');
      if (!change.heldKobo || change.settledAt) throw changeNotOpen();
      const held = change.heldKobo;
      const providerKobo =
        input.outcome === 'provider' ? held : input.outcome === 'customer' ? 0 : (input.providerKobo ?? 0);
      if (providerKobo > held) throw splitTooLarge(held);
      const customerKobo = held - providerKobo;
      const job = (await jobs.lock(change.jobId))!;
      await decisions.record({
        adminId,
        action: 'jobs.held_fare_settled',
        subjectType: 'change',
        subjectId: changeId,
        details: { jobId: job.id, heldKobo: held, paidTo: input.outcome, providerKobo, customerKobo },
      });
      const reference = `change:${change.id}:held`;
      const memo = input.outcome === 'split' ? 'Visit fee' : 'Transport fare';
      await this.steps.release(job, providerKobo, reference, memo);
      await this.steps.refund(job, customerKobo, `${reference}:refund`, 'Held fare refunded');
      const settled = await changes.update(changeId, {
        heldOutcome: input.outcome,
        heldProviderKobo: providerKobo,
        settledBy: adminId,
        settledAt: clock.now(),
      });
      await this.log(job, settled, 'admin', adminId, 'held_fare_settled', {
        outcome: input.outcome,
        providerKobo,
        customerKobo,
      });
      return settled;
    });
  }

  forAdmin(limit: number, after?: PageCursor): Promise<ChangeRequest[]> {
    return this.ctx.changes.forAdmin(limit, after);
  }

  private priced(previous: number, newTotal: number): ChangeStatus {
    return newTotal - previous > percentOf(previous, CHANGE_REVIEW_PERCENT)
      ? 'awaiting_review'
      : 'awaiting_customer';
  }

  private async lockWorking(userId: string, jobId: string, party: 'customer' | 'provider') {
    const locked = await this.steps.lockFor(userId, jobId, party);
    this.steps.expect(locked.job, 'in_progress');
    if (await this.ctx.changes.open(jobId)) throw changeOpen();
    return locked;
  }

  private async lockChange(job: Job, changeId: string, ...statuses: ChangeStatus[]): Promise<ChangeRequest> {
    const change = await this.ctx.changes.lock(changeId);
    if (change?.jobId !== job.id) throw new NotFoundError('Change');
    if (!statuses.includes(change.status)) throw changeNotOpen();
    return change;
  }

  private log(
    job: Job,
    change: ChangeRequest,
    actor: Party,
    actorId: string,
    type: string,
    extra: Record<string, unknown> = {},
  ) {
    return this.steps.log(job, {
      actor,
      actorId,
      type,
      data: { changeId: change.id, status: change.status, newTotalKobo: change.newTotalKobo, ...extra },
    });
  }
}
