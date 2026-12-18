import type { Kobo } from '../../../shared/kernel/index.js';

export type EarlyPayoutStatus = 'requested' | 'released' | 'declined' | 'withdrawn';

// A Business Plus provider asking the customer to release part of the escrow before the work is finished.
export interface EarlyPayout {
  id: string;
  jobId: string;
  providerId: string;
  amountKobo: Kobo;
  reason: string;
  status: EarlyPayoutStatus;
  declineNote: string | null;
  respondedAt: Date | null;
  createdAt: Date;
}

// At most this share of what is in escrow can go early, so most of the money still waits for the finished work.
export const MAX_EARLY_PAYOUT_PERCENT = 50;

export const maxEarlyPayout = (escrowKobo: Kobo): Kobo =>
  Math.floor((escrowKobo * MAX_EARLY_PAYOUT_PERCENT) / 100);
