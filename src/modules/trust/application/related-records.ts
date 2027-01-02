import { addDays, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { DisputesApi } from '../../disputes/index.js';
import type { JobsApi } from '../../jobs/index.js';
import type { PaymentsApi } from '../../payments/index.js';

export interface RelatedApis {
  jobs: Pick<JobsApi, 'bookingCounts'>;
  disputes: DisputesApi;
  payments: Pick<PaymentsApi, 'payouts'>;
}

export interface Related {
  bookings: { total: number; active: number };
  openDisputes: number;
  // Transfers to the account's bank in the last 30 days.
  payouts: { count: number; totalKobo: Kobo; failed: number };
}

const PAYOUT_WINDOW_DAYS = 30;

// What else the team should see about each account on a case: its bookings, open disputes and recent
// payouts.
export class RelatedRecords {
  constructor(private readonly deps: RelatedApis & { clock: Clock }) {}

  async forAccounts(userIds: string[]): Promise<Map<string, Related>> {
    const entries = await Promise.all(
      userIds.map(async (userId) => [userId, await this.forAccount(userId)] as const),
    );
    return new Map(entries);
  }

  private async forAccount(userId: string): Promise<Related> {
    const { jobs, disputes, payments, clock } = this.deps;
    const since = addDays(clock.now(), -PAYOUT_WINDOW_DAYS);
    const [bookings, openDisputes, payouts] = await Promise.all([
      jobs.bookingCounts(userId),
      disputes.openCountFor(userId),
      payments.payouts(userId),
    ]);
    const recent = payouts.filter((payout) => payout.createdAt >= since);
    return {
      bookings,
      openDisputes,
      payouts: {
        count: recent.length,
        totalKobo: recent.reduce((sum, payout) => sum + payout.amountKobo, 0),
        failed: recent.filter((payout) => payout.status === 'failed').length,
      },
    };
  }
}
