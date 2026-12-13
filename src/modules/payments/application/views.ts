import { shortRef } from '../../../shared/kernel/index.js';
import type { BankAccount, Payment, Payout } from '../domain/payment.js';
import type { PaymentService } from './payment-service.js';

export async function toPaymentView(payment: Payment, service: PaymentService) {
  const bank = service.escrowBank;
  return {
    id: payment.id,
    reference: payment.reference,
    jobId: payment.jobId,
    purpose: payment.purpose,
    description: payment.description,
    amountKobo: payment.amountKobo,
    method: payment.method,
    status: payment.status,
    channel: payment.channel,
    rejectionReason: payment.rejectionReason,
    receiptUrl: await service.receiptUrl(payment),
    submittedAt: payment.submittedAt,
    settledAt: payment.settledAt,
    createdAt: payment.createdAt,
    options: {
      checkout: service.checkoutAvailable,
      bankTransfer: bank ? { ...bank, transferReference: shortRef('PAY', payment.id) } : null,
    },
  };
}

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
