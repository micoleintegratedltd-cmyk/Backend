import type { FeeRate } from '../domain/fees.js';
import type { BankAccount, Payment, Payout } from '../domain/payment.js';

export const toPaymentView = (payment: Payment, checkoutAvailable: boolean) => ({
  id: payment.id,
  reference: payment.reference,
  jobId: payment.jobId,
  invoiceId: payment.invoiceId,
  purpose: payment.purpose,
  description: payment.description,
  amountKobo: payment.amountKobo,
  receivedKobo: payment.receivedKobo,
  status: payment.status,
  channel: payment.channel,
  settledAt: payment.settledAt,
  createdAt: payment.createdAt,
  options: { checkout: checkoutAvailable },
});

export const toBankAccountView = (account: BankAccount) => ({
  bankCode: account.bankCode,
  bankName: account.bankName,
  accountName: account.accountName,
  accountNumber: `•••••• ${account.lastFour}`,
  lastFour: account.lastFour,
  verifiedAt: account.verifiedAt,
});

export const toPayoutView = (payout: Payout, forAdmin = false) => ({
  id: payout.id,
  purpose: payout.purpose,
  jobId: payout.jobId,
  amountKobo: payout.amountKobo,
  status: payout.status,
  bankName: payout.bank?.bankName ?? null,
  lastFour: payout.bank?.lastFour ?? null,
  sentAt: payout.sentAt,
  completedAt: payout.completedAt,
  createdAt: payout.createdAt,
  ...(forAdmin
    ? { recipientId: payout.recipientId, attempts: payout.attempts, lastError: payout.lastError }
    : {}),
});

export const toFeeView = (rate: FeeRate) => ({
  payee: rate.payee,
  percent: rate.basisPoints / 100,
  updatedBy: rate.updatedBy,
  updatedAt: rate.updatedAt,
});

// One CSV cell. Text that a spreadsheet could read as a formula is prefixed with an apostrophe.
const csvCell = (value: string | number | null): string => {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

// A month of statement lines as CSV, amounts in naira.
export function toStatementCsv(
  lines: {
    createdAt: Date;
    kind: string;
    jobId: string | null;
    description: string | null;
    amountKobo: number;
  }[],
): string {
  const rows = lines.map((line) =>
    [line.createdAt.toISOString(), line.kind, line.jobId, line.description, line.amountKobo / 100]
      .map(csvCell)
      .join(','),
  );
  return ['date,type,job,description,amount_naira', ...rows].join('\n') + '\n';
}
