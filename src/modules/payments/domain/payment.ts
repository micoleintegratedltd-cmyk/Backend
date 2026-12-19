import type { Kobo } from '../../../shared/kernel/index.js';

export type PaymentPurpose = 'deposit' | 'top_up' | 'subscription' | 'order';
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'underpaid';

export interface Payment {
  id: string;
  reference: string;
  // A payment is for exactly one of a job, a shop order or a premium plan invoice.
  jobId: string | null;
  invoiceId: string | null;
  orderId: string | null;
  payerId: string;
  purpose: PaymentPurpose;
  description: string;
  amountKobo: Kobo;
  status: PaymentStatus;
  providerReference: string | null;
  channel: string | null;
  // What Payaza says actually arrived. Null until money comes in.
  receivedKobo: Kobo | null;
  settledAt: Date | null;
  // When we last asked Payaza about it because we hadn't heard back.
  checkedAt: Date | null;
  createdAt: Date;
}

// A payment can still be paid while it's pending.
export const isOpen = (payment: Payment): boolean => payment.status === 'pending';

// What the money is for. The database makes sure every payment has exactly one of the two.
export type PaymentSubject =
  | { kind: 'job'; jobId: string }
  | { kind: 'order'; orderId: string }
  | { kind: 'invoice'; invoiceId: string };

export function subjectOf(payment: Pick<Payment, 'id' | 'jobId' | 'invoiceId' | 'orderId'>): PaymentSubject {
  if (payment.jobId) return { kind: 'job', jobId: payment.jobId };
  if (payment.orderId) return { kind: 'order', orderId: payment.orderId };
  if (payment.invoiceId) return { kind: 'invoice', invoiceId: payment.invoiceId };
  throw new Error(`Payment ${payment.id} has no job, order or invoice.`);
}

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
  jobId: string | null;
  amountKobo: Kobo;
  status: 'pending' | 'processing' | 'succeeded' | 'moved_to_payout';
  lastError: string | null;
  createdAt: Date;
}

export interface BankAccount extends BankSnapshot {
  userId: string;
  verifiedAt: Date;
}

// Splits a refund across the job's payments, newest first, so each part goes back the way it came in.
// Anything that can't be matched to a payment is returned as `unmatched` and goes out by bank transfer.
export function allocateRefund(
  amount: Kobo,
  payments: { id: string; amountKobo: Kobo; refundedKobo: Kobo }[],
): { parts: { paymentId: string; amount: Kobo }[]; unmatched: Kobo } {
  const parts: { paymentId: string; amount: Kobo }[] = [];
  let left = amount;
  for (const payment of payments) {
    if (left <= 0) break;
    const room = payment.amountKobo - payment.refundedKobo;
    if (room <= 0) continue;
    const part = Math.min(room, left);
    parts.push({ paymentId: payment.id, amount: part });
    left -= part;
  }
  return { parts, unmatched: left };
}
