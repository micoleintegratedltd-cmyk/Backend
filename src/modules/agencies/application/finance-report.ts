import { csv, zip } from '../../../shared/export/index.js';
import { lagosMonth, shortRef, vatInside, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { JobsApi } from '../../jobs/index.js';
import { toStatementCsv, type PaymentsApi } from '../../payments/index.js';
import type { AgencyAccess } from './access-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const naira = (kobo: Kobo) => kobo / 100;

export interface FinanceWindow {
  from: Date;
  to: Date;
}

// The agency's money added up for a period: what it earned, AskMico's fees and the VAT inside them, money
// still held for jobs under way, and every finished job with its own figures. Also the monthly zip export.
export class FinanceReport {
  constructor(
    private readonly deps: {
      payments: PaymentsApi;
      jobs: JobsApi;
      clock: Clock;
    },
  ) {}

  window(query: { month?: string; days?: number }): FinanceWindow {
    if (query.month) return lagosMonth(query.month);
    const to = this.deps.clock.now();
    return { from: new Date(to.getTime() - (query.days ?? 30) * DAY_MS), to };
  }

  // Finished jobs in the window, newest first, each with what the agency was paid and AskMico's fee.
  async completedJobs(access: AgencyAccess, window: FinanceWindow) {
    const { payments, jobs } = this.deps;
    const [list, released] = await Promise.all([
      jobs.providerJobs(access.agencyId, {
        state: 'completed',
        completedFrom: window.from,
        completedTo: window.to,
      }),
      // Money can be released a little before the job is marked complete, so look back a month further.
      payments.releasedByJob(access.agencyId, {
        from: new Date(window.from.getTime() - 31 * DAY_MS),
        to: this.deps.clock.now(),
      }),
    ]);
    const money = new Map(released.map((line) => [line.jobId, line]));
    return list.map((job) => {
      const line = money.get(job.id);
      return {
        id: job.id,
        reference: shortRef('JB', job.id),
        title: job.title,
        completedAt: job.completedAt,
        agreedTotalKobo: job.agreedTotalKobo,
        earnedKobo: line?.earnedKobo ?? 0,
        feeKobo: line?.feeKobo ?? 0,
      };
    });
  }

  async summary(access: AgencyAccess, window: FinanceWindow) {
    const { payments, jobs } = this.deps;
    const [released, active, completed] = await Promise.all([
      payments.releasedByJob(access.agencyId, window),
      jobs.providerJobs(access.agencyId, { state: 'active' }),
      jobs.providerJobs(access.agencyId, {
        state: 'completed',
        completedFrom: window.from,
        completedTo: window.to,
      }),
    ]);
    const earnedKobo = released.reduce((sum, line) => sum + line.earnedKobo, 0);
    const feesKobo = released.reduce((sum, line) => sum + line.feeKobo, 0);
    return {
      from: window.from,
      to: window.to,
      // What customers paid for the work released in the period, before AskMico's fee.
      grossKobo: earnedKobo + feesKobo,
      feesKobo,
      // AskMico's fee includes 7.5% VAT; this is that VAT, for the agency's books.
      feeVatKobo: vatInside(feesKobo),
      earnedKobo,
      // Customers' money still in escrow for jobs under way right now.
      heldKobo: await payments.escrowTotal(active.map((job) => job.id)),
      jobsUnderWay: active.length,
      jobsCompleted: completed.length,
    };
  }

  // A zip with the month's summary, statement and finished jobs as CSV files, amounts in naira.
  async export(access: AgencyAccess, month: string): Promise<Buffer> {
    const window = lagosMonth(month);
    const [summary, statement, completed] = await Promise.all([
      this.summary(access, window),
      this.deps.payments.statement(access.agencyId, month),
      this.completedJobs(access, window),
    ]);
    const files = [
      {
        name: `summary-${month}.csv`,
        content: csv(
          [
            'month',
            'gross_naira',
            'askmico_fees_naira',
            'vat_in_fees_naira',
            'earned_naira',
            'held_now_naira',
            'jobs_completed',
            'paid_out_naira',
          ],
          [
            [
              month,
              naira(summary.grossKobo),
              naira(summary.feesKobo),
              naira(summary.feeVatKobo),
              naira(summary.earnedKobo),
              naira(summary.heldKobo),
              summary.jobsCompleted,
              naira(statement.paidOutKobo),
            ],
          ],
        ),
      },
      { name: `statement-${month}.csv`, content: toStatementCsv(statement.lines) },
      {
        name: `completed-jobs-${month}.csv`,
        content: csv(
          ['reference', 'title', 'completed_at', 'agreed_naira', 'askmico_fee_naira', 'earned_naira'],
          completed.map((job) => [
            job.reference,
            job.title,
            job.completedAt?.toISOString() ?? null,
            job.agreedTotalKobo === null ? null : naira(job.agreedTotalKobo),
            naira(job.feeKobo),
            naira(job.earnedKobo),
          ]),
        ),
      },
    ];
    return zip(files, this.deps.clock.now());
  }
}
