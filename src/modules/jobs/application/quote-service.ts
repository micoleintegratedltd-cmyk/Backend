import { NotFoundError } from '../../../shared/kernel/index.js';
import { chargesMissing, quoteExpired, quoteNotOpen, validityInPast, wrongStage } from '../domain/errors.js';
import { ACTIVE_STATUSES, type Job } from '../domain/job.js';
import {
  isExpired,
  missingCharges,
  sumCharges,
  transportOf,
  type ChargeLine,
  type MaterialLine,
  type Quote,
  type QuoteRejectReason,
} from '../domain/quote.js';
import type { JobSteps, JobsContext } from './context.js';

export interface QuoteInput {
  charges: ChargeLine[];
  materials: MaterialLine[];
  validUntil: string;
  durationDays?: number | null;
  warrantyMonths?: number | null;
  approach?: string | null;
  note?: string | null;
}

const lagosToday = (now: Date) => new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);

// The artisan prices the job, and the customer accepts, sends it back or turns it down. The first quote is
// priced from the request; the revised one after the site visit.
export class QuoteService {
  constructor(
    private readonly ctx: JobsContext,
    private readonly steps: JobSteps,
  ) {}

  async send(providerId: string, jobId: string, input: QuoteInput): Promise<Quote> {
    const { db, quotes, clock } = this.ctx;
    const missing = missingCharges(input.charges);
    if (missing.length > 0) throw chargesMissing(missing);
    if (input.validUntil < lagosToday(clock.now())) throw validityInPast();

    return db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      const revised = job.acceptedQuoteId !== null;
      this.steps.expect(
        job,
        ...(revised ? (['visited', 'revised_quoted'] as const) : (['quoting', 'quoted'] as const)),
      );
      const quote = await quotes.create({
        jobId,
        kind: revised ? 'revised' : 'initial',
        charges: input.charges,
        materials: input.materials,
        totalKobo: sumCharges(input.charges),
        transportKobo: transportOf(input.charges),
        durationDays: input.durationDays ?? null,
        warrantyMonths: input.warrantyMonths ?? null,
        approach: input.approach ?? null,
        note: input.note ?? null,
        validUntil: input.validUntil,
        sentAt: clock.now(),
      });
      await this.steps.update(job, { status: revised ? 'revised_quoted' : 'quoted' });
      await this.steps.log(job, {
        actor: 'provider',
        actorId: providerId,
        type: 'quote_sent',
        data: { quoteId: quote.id, version: quote.version, kind: quote.kind, totalKobo: quote.totalKobo },
      });
      return quote;
    });
  }

  // After the visit the artisan can say the first price still stands, so the job goes straight to ready.
  async keepOriginal(providerId: string, jobId: string): Promise<Job> {
    return this.ctx.db.transaction(async () => {
      const { job } = await this.steps.lockFor(providerId, jobId, 'provider');
      this.steps.expect(job, 'visited');
      const ready = await this.steps.update(job, { status: 'ready' });
      await this.steps.log(job, { actor: 'provider', actorId: providerId, type: 'quote_kept' });
      return ready;
    });
  }

  // Remembers when the customer first opened the quote, so the artisan knows it was seen.
  async markViewed(job: Job): Promise<void> {
    const latest = (await this.ctx.quotes.latest([job.id])).get(job.id);
    if (latest?.status === 'sent' && !latest.viewedAt)
      await this.ctx.quotes.update(latest.id, { viewedAt: this.ctx.clock.now() });
  }

  async accept(customerId: string, jobId: string, quoteId: string): Promise<Job> {
    const { db, projects, jobs, quotes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job, quote } = await this.lockOpenQuote(customerId, jobId, quoteId);
      if (isExpired(quote, clock.now())) throw quoteExpired();
      await quotes.update(quote.id, { status: 'accepted', respondedAt: clock.now() });
      const log = (data: Record<string, unknown>) =>
        this.steps.log(job, {
          actor: 'customer',
          actorId: customerId,
          type: 'quote_accepted',
          data: { quoteId, version: quote.version, totalKobo: quote.totalKobo, ...data },
        });

      if (quote.kind === 'initial') {
        this.steps.expect(job, 'quoted');
        const updated = await this.steps.update(job, {
          status: 'awaiting_payment',
          agreedTotalKobo: quote.totalKobo,
          transportKobo: quote.transportKobo,
          acceptedQuoteId: quote.id,
        });
        await projects.markHired(job.projectId, job.providerId);
        // The customer has picked this artisan, so the other artisans' jobs for the project close.
        for (const other of await jobs.list({ projectId: job.projectId, statuses: ACTIVE_STATUSES })) {
          if (other.id === job.id) continue;
          const closed = await this.steps.close(
            (await jobs.lock(other.id))!,
            'customer',
            'hired_someone_else',
          );
          await this.steps.log(closed, { actor: 'customer', actorId: customerId, type: 'job_cancelled' });
        }
        await this.steps.requestPayment(updated, 'deposit', quote.totalKobo);
        await log({});
        return updated;
      }

      this.steps.expect(job, 'revised_quoted');
      const difference = quote.totalKobo - (job.agreedTotalKobo ?? 0);
      const base = { acceptedQuoteId: quote.id, transportKobo: quote.transportKobo };
      let updated: Job;
      if (difference > 0) {
        updated = await this.steps.update(job, {
          ...base,
          status: 'awaiting_top_up',
          pendingTotalKobo: quote.totalKobo,
        });
        await this.steps.requestPayment(updated, 'top_up', difference);
      } else {
        await this.steps.refund(job, -difference, `quote:${quote.id}:refund`, 'Revised quote is lower');
        updated = await this.steps.update(job, {
          ...base,
          status: 'ready',
          agreedTotalKobo: quote.totalKobo,
        });
      }
      await log({ differenceKobo: difference });
      return updated;
    });
  }

  // The customer sends the quote back, pointing at the lines they want looked at again.
  async requestChanges(
    customerId: string,
    jobId: string,
    quoteId: string,
    input: { lines: string[]; note: string },
  ): Promise<Quote> {
    const { db, quotes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job, quote } = await this.lockOpenQuote(customerId, jobId, quoteId);
      const updated = await quotes.update(quote.id, {
        status: 'changes_requested',
        respondedAt: clock.now(),
        responseNote: input.note,
        flaggedLines: input.lines,
      });
      await this.steps.update(job, { status: quote.kind === 'initial' ? 'quoting' : 'visited' });
      await this.steps.log(job, {
        actor: 'customer',
        actorId: customerId,
        type: 'quote_changes_requested',
        data: { quoteId, version: quote.version, lines: input.lines },
      });
      return updated;
    });
  }

  // Turning down the first quote just closes this artisan's job. Turning down the revised one ends the
  // booking: the artisan keeps the transport fare for the visit and the rest goes back to the customer.
  async reject(
    customerId: string,
    jobId: string,
    quoteId: string,
    input: { reason: QuoteRejectReason; note: string | null },
  ): Promise<Job> {
    const { db, quotes, clock } = this.ctx;
    return db.transaction(async () => {
      const { job, quote } = await this.lockOpenQuote(customerId, jobId, quoteId);
      await quotes.update(quote.id, {
        status: 'rejected',
        respondedAt: clock.now(),
        rejectReason: input.reason,
        responseNote: input.note,
      });
      const money =
        quote.kind === 'revised' ? await this.steps.payFareRefundRest(job, `quote:${quote.id}:rejected`) : {};
      const closed = await this.steps.close(job, 'customer', 'quote_rejected');
      await this.steps.log(closed, {
        actor: 'customer',
        actorId: customerId,
        type: 'quote_rejected',
        data: { quoteId, version: quote.version, reason: input.reason, ...money },
      });
      return closed;
    });
  }

  private async lockOpenQuote(customerId: string, jobId: string, quoteId: string) {
    const { job } = await this.steps.lockFor(customerId, jobId, 'customer');
    const quote = await this.ctx.quotes.lock(quoteId);
    if (quote?.jobId !== jobId) throw new NotFoundError('Quote');
    if (quote.status !== 'sent') throw quoteNotOpen();
    if (job.status !== 'quoted' && job.status !== 'revised_quoted') throw wrongStage(job.status);
    return { job, quote };
  }
}
