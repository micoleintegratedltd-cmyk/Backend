import type { Kobo, PageCursor } from '../../../shared/kernel/index.js';
import type { FeePayee, FeeRate } from './fees.js';
import type { AccountRef, JournalDraft, PostingLine } from './ledger.js';
import type {
  BankAccount,
  BankSnapshot,
  CardRefund,
  Payment,
  PaymentPurpose,
  PaymentStatus,
  Payout,
  PayoutStatus,
} from './payment.js';

export interface StatementLine {
  journalId: string;
  kind: string;
  jobId: string | null;
  memo: string | null;
  amount: Kobo;
  createdAt: Date;
}

export interface LedgerRepository {
  // Records the journal and its lines. Returns false if the reference was already recorded. Throws if a
  // guarded account would go below zero.
  post(draft: JournalDraft, lines: PostingLine[], at: Date): Promise<boolean>;
  balance(account: AccountRef): Promise<Kobo>;
  balances(accounts: AccountRef[]): Promise<Kobo[]>;
  statement(
    account: AccountRef,
    range: { from: Date | null; to: Date | null; limit: number },
  ): Promise<StatementLine[]>;
  // Money that moved out of or into the account between two dates.
  totals(account: AccountRef, range: { from: Date; to: Date }): Promise<{ added: Kobo; removed: Kobo }>;
  monthly(account: AccountRef, range: { from: Date; to: Date }): Promise<{ month: string; added: Kobo }[]>;
  // For each job, what the provider was paid from it and the fee AskMico kept, over releases in the window.
  releasedByJob(
    providerId: string,
    range: { from: Date; to: Date },
  ): Promise<{ jobId: string; earnedKobo: Kobo; feeKobo: Kobo }[]>;
  // Money still in escrow across these jobs.
  escrowTotal(jobIds: string[]): Promise<Kobo>;
}

export type NewPayment = Omit<
  Payment,
  'id' | 'reference' | 'status' | 'providerReference' | 'channel' | 'receivedKobo' | 'settledAt' | 'checkedAt'
>;

export interface PaymentRepository {
  create(payment: NewPayment): Promise<Payment>;
  find(paymentId: string): Promise<Payment | null>;
  findByReference(reference: string): Promise<Payment | null>;
  // Locks the row until the transaction ends.
  lock(paymentId: string): Promise<Payment | null>;
  update(
    paymentId: string,
    changes: Partial<Omit<Payment, 'id' | 'reference' | 'jobId' | 'invoiceId' | 'orderId'>>,
  ): Promise<Payment>;
  listForJob(jobId: string): Promise<Payment[]>;
  listForPayer(payerId: string, limit: number): Promise<Payment[]>;
  // Newest first, for the admin transaction list.
  recent(filter: {
    status?: PaymentStatus;
    purpose?: PaymentPurpose;
    before?: PageCursor;
    limit: number;
  }): Promise<Payment[]>;
  cancelOpen(jobId: string): Promise<number>;
  cancelOpenForInvoice(invoiceId: string): Promise<number>;
  cancelOpenForOrder(orderId: string): Promise<number>;
  // Pending and replaced payments with no money recorded yet, made in the window and not checked since
  // `checkedBefore`. The ones checked longest ago come first.
  dueForCheck(filter: {
    createdAfter: Date;
    createdBefore: Date;
    checkedBefore: Date;
    limit: number;
  }): Promise<Payment[]>;
  // How much has gone back to each of these payments, by card or by bank.
  refundedByPayment(paymentIds: string[]): Promise<Map<string, Kobo>>;
}

export type NewPayout = Pick<Payout, 'recipientId' | 'purpose' | 'jobId' | 'paymentId' | 'amountKobo'> & {
  bank: BankSnapshot | null;
};

export interface PayoutRepository {
  create(payout: NewPayout, at: Date): Promise<Payout>;
  find(payoutId: string): Promise<Payout | null>;
  findByReference(reference: string): Promise<Payout | null>;
  lock(payoutId: string): Promise<Payout | null>;
  update(payoutId: string, changes: Partial<Omit<Payout, 'id' | 'recipientId' | 'purpose'>>): Promise<Payout>;
  // Payouts that are due to be sent, oldest first.
  due(now: Date, limit: number): Promise<string[]>;
  // Payouts sent a while ago that still haven't reported back.
  stale(sentBefore: Date, limit: number): Promise<string[]>;
  // Gives every payout waiting for this user's bank account the new details and makes it due.
  attachBank(recipientId: string, bank: BankSnapshot, now: Date): Promise<string[]>;
  listForRecipient(recipientId: string, limit: number): Promise<Payout[]>;
  listByStatus(status: PayoutStatus, limit: number): Promise<Payout[]>;
  recent(filter: { status?: PayoutStatus; before?: PageCursor; limit: number }): Promise<Payout[]>;
  // Money on its way to the user right now.
  inFlight(recipientId: string): Promise<Kobo>;
}

export interface CardRefundRepository {
  create(
    refund: Omit<CardRefund, 'id' | 'status' | 'lastError' | 'createdAt'>,
    at: Date,
  ): Promise<CardRefund>;
  lock(refundId: string): Promise<CardRefund | null>;
  update(refundId: string, changes: Partial<Pick<CardRefund, 'status' | 'lastError'>>): Promise<CardRefund>;
  pending(limit: number): Promise<string[]>;
}

export interface BankAccountRepository {
  find(userId: string): Promise<BankAccount | null>;
  save(account: BankAccount): Promise<BankAccount>;
  // Users who saved the same bank account, one group per account.
  shared(): Promise<{ key: string; userIds: string[] }[]>;
}

export interface FeeRateRepository {
  list(): Promise<FeeRate[]>;
  // The payee's rate in basis points; 0 when it was never set.
  basisPoints(payee: FeePayee): Promise<number>;
  set(payee: FeePayee, basisPoints: number, adminId: string): Promise<FeeRate>;
}
