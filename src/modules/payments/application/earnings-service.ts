import { type Clock, type Kobo } from '../../../shared/kernel/index.js';
import { accounts } from '../domain/ledger.js';
import type { PayoutRepository } from '../domain/repositories.js';
import type { Ledger } from './ledger.js';

export interface EarningsSummary {
  from: Date;
  to: Date;
  earnedKobo: Kobo;
  paidOutKobo: Kobo;
  // Released to the provider and not yet on its way to their bank.
  availableKobo: Kobo;
  // On its way to their bank right now.
  inTransitKobo: Kobo;
  byMonth: { month: string; earnedKobo: Kobo }[];
  transactions: {
    id: string;
    kind: 'earning' | 'payout';
    jobId: string | null;
    description: string | null;
    amountKobo: Kobo;
    createdAt: Date;
  }[];
}

// Lagos is an hour ahead of UTC all year round.
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const STATEMENT_LINES = 2000;

// A provider's money: what they earned, what was paid out and what's still to come.
export class EarningsService {
  constructor(
    private readonly ledger: Ledger,
    private readonly payouts: PayoutRepository,
    private readonly clock: Clock,
  ) {}

  // The summary for a recent period, like '30d' for the last 30 days or '6m' for the last 6 months.
  forPeriod(userId: string, period: `${number}${'d' | 'm'}`): Promise<EarningsSummary> {
    const to = this.clock.now();
    const from = new Date(to);
    const amount = Number.parseInt(period, 10);
    if (period.endsWith('d')) from.setUTCDate(from.getUTCDate() - amount);
    else from.setUTCMonth(from.getUTCMonth() - amount);
    return this.summary(userId, from, to);
  }

  async summary(userId: string, from: Date, to: Date = this.clock.now()): Promise<EarningsSummary> {
    const account = accounts.providerPayable(userId);
    const repo = this.ledger.repository;
    const [totals, balance, inFlight, months, lines] = await Promise.all([
      repo.totals(account, { from, to }),
      repo.balance(account),
      this.payouts.inFlight(userId),
      repo.monthly(account, { from, to }),
      repo.statement(account, { from, to, limit: 50 }),
    ]);
    return {
      from,
      to,
      earnedKobo: totals.added,
      paidOutKobo: totals.removed,
      availableKobo: Math.max(0, balance - inFlight),
      inTransitKobo: inFlight,
      byMonth: months.map((month) => ({ month: month.month, earnedKobo: month.added })),
      transactions: lines.map((line) => ({
        id: line.journalId,
        kind: line.amount > 0 ? 'earning' : 'payout',
        jobId: line.jobId,
        description: line.memo,
        amountKobo: line.amount,
        createdAt: line.createdAt,
      })),
    };
  }

  // Every earning and payout in one Lagos calendar month, like '2026-11', oldest first, for the monthly
  // statement download.
  async statement(userId: string, month: string) {
    const [year, monthIndex] = month.split('-').map(Number) as [number, number];
    const from = new Date(Date.UTC(year, monthIndex - 1, 1) - LAGOS_OFFSET_MS);
    const to = new Date(Date.UTC(year, monthIndex, 1) - LAGOS_OFFSET_MS - 1);
    const account = accounts.providerPayable(userId);
    const [totals, lines] = await Promise.all([
      this.ledger.repository.totals(account, { from, to }),
      this.ledger.repository.statement(account, { from, to, limit: STATEMENT_LINES }),
    ]);
    return {
      month,
      earnedKobo: totals.added,
      paidOutKobo: totals.removed,
      lines: lines.reverse().map((line) => ({
        id: line.journalId,
        kind: line.amount > 0 ? ('earning' as const) : ('payout' as const),
        jobId: line.jobId,
        description: line.memo,
        amountKobo: line.amount,
        createdAt: line.createdAt,
      })),
    };
  }
}
