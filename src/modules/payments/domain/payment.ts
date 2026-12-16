import type { Kobo } from '../../../shared/kernel/index.js';

export type PaymentPurpose = 'deposit' | 'top_up';
export type PaymentMethod = 'checkout' | 'bank_transfer';
export type PaymentStatus = 'pending' | 'submitted' | 'succeeded' | 'failed' | 'cancelled';

export interface Payment {
  id: string;
  reference: string;
  jobId: string;
  payerId: string;
  purpose: PaymentPurpose;
  description: string;
  amountKobo: Kobo;
  method: PaymentMethod | null;
  status: PaymentStatus;
  providerReference: string | null;
  channel: string | null;
  receiptKey: string | null;
  submittedAt: Date | null;
  reviewedBy: string | null;
  rejectionReason: string | null;
  settledAt: Date | null;
  createdAt: Date;
}

// A payment can still be paid while it's pending. Once a transfer receipt is in, an admin has to look at it.
export const isOpen = (payment: Payment): boolean => payment.status === 'pending';

export type PayoutPurpose = 'earnings' | 'refund';
export type PayoutStatus = 'awaiting_bank_account' | 'pending' | 'processing' | 'succeeded' | 'failed';

export interface BankSnapshot {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  lastFour: string;
}

export interface Payout {
  id: string;
  recipientId: string;
  purpose: PayoutPurpose;
  jobId: string | null;
  paymentId: string | null;
  amountKobo: Kobo;
  status: PayoutStatus;
  reference: string | null;
  attempts: number;
  bank: BankSnapshot | null;
  lastError: string | null;
  nextAttemptAt: Date | null;
  sentAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

export const MAX_PAYOUT_ATTEMPTS = 5;

// Waits 1, 5, 15 then 60 minutes between tries.
const RETRY_DELAYS_SECONDS = [60, 300, 900, 3600];
export const retryDelaySeconds = (attempts: number): number =>
  RETRY_DELAYS_SECONDS[Math.min(attempts - 1, RETRY_DELAYS_SECONDS.length - 1)] ?? 3600;

export interface CardRefund {
  id: string;
  paymentId: string;
  customerId: string;
  jobId: string;
  amountKobo: Kobo;
  status: 'pending' | 'processing' | 'succeeded' | 'moved_to_payout';
  lastError: string | null;
  createdAt: Date;
}

export interface BankAccount extends BankSnapshot {
  userId: string;
  verifiedAt: Date;
}

// AskMico's own bank account that customers can transfer into, set by an admin. There is only one, and this
// fixed id names it in the database and in the decision log.
export const ESCROW_ACCOUNT_ID = '00000000-0000-4000-8000-000000000001';

export interface EscrowAccount extends BankSnapshot {
  updatedBy: string;
  updatedAt: Date;
}

// Splits a refund across the job's payments, newest first, so each part goes back the way it came in.
// Anything that can't be matched to a payment is returned as `unmatched` and goes out by bank transfer.
export function allocateRefund(
  amount: Kobo,
  payments: { id: string; method: PaymentMethod | null; amountKobo: Kobo; refundedKobo: Kobo }[],
): { parts: { paymentId: string; method: PaymentMethod | null; amount: Kobo }[]; unmatched: Kobo } {
  const parts: { paymentId: string; method: PaymentMethod | null; amount: Kobo }[] = [];
  let left = amount;
  for (const payment of payments) {
    if (left <= 0) break;
    const room = payment.amountKobo - payment.refundedKobo;
    if (room <= 0) continue;
    const part = Math.min(room, left);
    parts.push({ paymentId: payment.id, method: payment.method, amount: part });
    left -= part;
  }
  return { parts, unmatched: left };
}
