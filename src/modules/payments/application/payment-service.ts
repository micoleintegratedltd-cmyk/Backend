import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  bankTransferOff,
  gatewayOff,
  invalidWebhookSignature,
  paymentAwaitingReview,
  paymentClosed,
  paymentNotSubmitted,
  paymentNotYours,
} from '../domain/errors.js';
import { accounts } from '../domain/ledger.js';
import {
  isOpen,
  type EscrowAccount,
  type Payment,
  type PaymentMethod,
  type PaymentPurpose,
  type PaymentStatus,
} from '../domain/payment.js';
import type { EscrowAccountRepository, PaymentRepository } from '../domain/repositories.js';
import type { Ledger } from './ledger.js';
import type { PaymentGateway } from './ports.js';
import type { PayoutService } from './payout-service.js';

export const RECEIPT_UPLOAD: UploadKind = {
  prefix: 'payments/receipts',
  maxBytes: 10 * 1024 * 1024,
  contentTypes: ['image/jpeg', 'image/png', 'application/pdf'],
};

export interface PaymentRequest {
  jobId: string;
  payerId: string;
  purpose: PaymentPurpose;
  amountKobo: Kobo;
  description: string;
}

export interface PaymentServiceDeps {
  db: Database;
  payments: PaymentRepository;
  ledger: Ledger;
  gateway: PaymentGateway | null;
  escrowAccounts: EscrowAccountRepository;
  uploads: Uploads;
  identity: IdentityApi;
  events: EventBus;
  clock: Clock;
  logger: Logger;
  payouts: PayoutService;
  decisions: DecisionLog;
  // The frontend's address. Payaza sends the customer back to its payment page after checkout.
  appUrl: string;
}

// Collects customers' money into escrow, by Payaza checkout or by bank transfer with a receipt.
export class PaymentService {
  constructor(private readonly deps: PaymentServiceDeps) {}

  // Asks the customer for money. Any older unpaid request for the same job is cancelled first.
  async request(input: PaymentRequest): Promise<Payment> {
    const { db, payments, clock } = this.deps;
    return db.transaction(async () => {
      await payments.cancelOpen(input.jobId);
      return payments.create({ ...input, createdAt: clock.now() });
    });
  }

  cancelOpen(jobId: string): Promise<number> {
    return this.deps.payments.cancelOpen(jobId);
  }

  async get(paymentId: string, payerId?: string): Promise<Payment> {
    const payment = await this.deps.payments.find(paymentId);
    if (!payment) throw new NotFoundError('Payment');
    if (payerId && payment.payerId !== payerId) throw paymentNotYours();
    return payment;
  }

  listForJob(jobId: string): Promise<Payment[]> {
    return this.deps.payments.listForJob(jobId);
  }

  listForPayer(payerId: string): Promise<Payment[]> {
    return this.deps.payments.listForPayer(payerId, 100);
  }

  // AskMico's account for bank transfers. Null until an admin sets it, and bank transfer is off until then.
  escrowBank(): Promise<EscrowAccount | null> {
    return this.deps.escrowAccounts.find();
  }

  get checkoutAvailable(): boolean {
    return this.deps.gateway !== null;
  }

  // Gets the payment ready for Payaza's checkout window and returns what the app needs to open it.
  async startCheckout(paymentId: string, payerId: string) {
    const { gateway, payments, identity } = this.deps;
    if (!gateway) throw gatewayOff();
    const payment = await this.payable(paymentId, payerId);
    await payments.update(payment.id, { method: 'checkout', rejectionReason: null });
    const payer = await identity.getUser(payerId);
    const [firstName = '', ...rest] = (payer?.fullName ?? '').split(' ');
    const customer = {
      email: payer?.email ?? null,
      firstName,
      lastName: rest.join(' '),
      phone: payer?.phone ?? null,
    };
    const returnUrl = `${this.deps.appUrl.replace(/\/$/, '')}/payments/${payment.id}`;
    return {
      ...gateway.checkout({
        amountKobo: payment.amountKobo,
        reference: payment.reference,
        customer,
        returnUrl,
      }),
      reference: payment.reference,
      customer,
    };
  }

  // Asks Payaza how the checkout went. The app calls this when the checkout window says it's done; the
  // webhook does the same job if the app never comes back.
  async verify(paymentId: string, payerId: string): Promise<Payment> {
    const { gateway, logger } = this.deps;
    const payment = await this.get(paymentId, payerId);
    if (payment.status !== 'pending' || payment.method !== 'checkout') return payment;
    if (!gateway) throw gatewayOff();
    const result = await gateway.findCollection(payment.reference);
    if (result.status === 'succeeded') {
      if (result.amountKobo !== null && result.amountKobo < payment.amountKobo) {
        logger.warn({ paymentId, received: result.amountKobo }, 'payment underpaid, left for an admin');
        return payment;
      }
      await this.settle(payment.id, {
        providerReference: result.providerReference,
        channel: result.channel,
        reviewedBy: null,
      });
    }
    return this.get(paymentId);
  }

  async beginReceiptUpload(
    payerId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    if (!(await this.escrowBank())) throw bankTransferOff();
    return this.deps.uploads.begin(RECEIPT_UPLOAD, payerId, file);
  }

  // The customer says they've transferred the money and sends the receipt. An admin checks it.
  async submitTransfer(paymentId: string, payerId: string, receiptKey: string): Promise<Payment> {
    const { db, payments, uploads, clock } = this.deps;
    if (!(await this.escrowBank())) throw bankTransferOff();
    const receipt = await uploads.confirm(RECEIPT_UPLOAD, payerId, receiptKey);
    return db.transaction(async () => {
      const payment = await this.payable(paymentId, payerId, true);
      return payments.update(payment.id, {
        method: 'bank_transfer',
        status: 'submitted',
        receiptKey: receipt.key,
        submittedAt: clock.now(),
        rejectionReason: null,
      });
    });
  }

  listAwaitingReview(): Promise<Payment[]> {
    return this.deps.payments.listByStatus('submitted', 'bank_transfer', 100);
  }

  listRecent(filter: { status?: PaymentStatus; method?: PaymentMethod }): Promise<Payment[]> {
    return this.deps.payments.recent({ ...filter, limit: 100 });
  }

  async confirmTransfer(paymentId: string, adminId: string): Promise<Payment> {
    const { db, payments, decisions } = this.deps;
    await db.transaction(async () => {
      const payment = await payments.lock(paymentId);
      if (!payment) throw new NotFoundError('Payment');
      if (payment.status !== 'submitted') throw paymentNotSubmitted();
      await this.settle(paymentId, {
        providerReference: null,
        channel: 'bank_transfer',
        reviewedBy: adminId,
      });
      await decisions.record({
        adminId,
        action: 'payments.transfer_confirmed',
        subjectType: 'payment',
        subjectId: paymentId,
        details: { jobId: payment.jobId, amountKobo: payment.amountKobo, receiptKey: payment.receiptKey },
      });
    });
    return this.get(paymentId);
  }

  async rejectTransfer(paymentId: string, adminId: string, reason: string): Promise<Payment> {
    const { db, payments, events, decisions } = this.deps;
    return db.transaction(async () => {
      const payment = await payments.lock(paymentId);
      if (!payment) throw new NotFoundError('Payment');
      if (payment.status !== 'submitted') throw paymentNotSubmitted();
      const updated = await payments.update(paymentId, {
        status: 'pending',
        reviewedBy: adminId,
        rejectionReason: reason,
      });
      await decisions.record({
        adminId,
        action: 'payments.transfer_rejected',
        subjectType: 'payment',
        subjectId: paymentId,
        details: {
          jobId: payment.jobId,
          amountKobo: payment.amountKobo,
          receiptKey: payment.receiptKey,
          reason,
        },
      });
      await events.publish('payments.transfer_rejected', {
        paymentId,
        jobId: payment.jobId,
        payerId: payment.payerId,
        reason,
      });
      return updated;
    });
  }

  receiptUrl(payment: Payment): Promise<string> | null {
    return payment.receiptKey ? this.deps.uploads.downloadUrl(payment.receiptKey) : null;
  }

  // Handles a Payaza webhook. Payments and payouts are both updated here; repeats are harmless.
  async handleNotice(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    body: unknown,
  ): Promise<void> {
    const { gateway, payments, logger, payouts } = this.deps;
    if (!gateway || !rawBody || !gateway.verifyNotice(rawBody, signature)) throw invalidWebhookSignature();
    const notice = gateway.readNotice(body);
    if (notice.kind === 'collection') {
      const payment = await payments.findByReference(notice.reference);
      if (!payment) return logger.warn({ reference: notice.reference }, 'payaza notice for unknown payment');
      if (notice.status !== 'succeeded') return;
      if (notice.amountKobo !== null && notice.amountKobo < payment.amountKobo) {
        return logger.warn({ paymentId: payment.id, received: notice.amountKobo }, 'payment underpaid');
      }
      await this.settle(payment.id, {
        providerReference: notice.providerReference,
        channel: notice.channel,
        reviewedBy: null,
      });
    } else if (notice.kind === 'payout') {
      await payouts.applyResult(notice.reference, notice.status, notice.message);
    }
  }

  // Puts the payment's money into the job's escrow. Safe to call more than once.
  private async settle(
    paymentId: string,
    details: { providerReference: string | null; channel: string | null; reviewedBy: string | null },
  ): Promise<void> {
    const { db, payments, ledger, events, clock } = this.deps;
    await db.transaction(async () => {
      const payment = await payments.lock(paymentId);
      if (!payment || payment.status === 'succeeded') return;
      await payments.update(paymentId, {
        status: 'succeeded',
        settledAt: clock.now(),
        providerReference: details.providerReference ?? payment.providerReference,
        channel: details.channel ?? payment.channel,
        reviewedBy: details.reviewedBy ?? payment.reviewedBy,
      });
      await ledger.post({
        kind: 'collection',
        reference: `collect:${payment.id}`,
        jobId: payment.jobId,
        memo: payment.description,
        movements: [
          { from: accounts.collections(), to: accounts.escrow(payment.jobId), amount: payment.amountKobo },
        ],
      });
      await events.publish('payments.payment_received', {
        paymentId,
        jobId: payment.jobId,
        payerId: payment.payerId,
        purpose: payment.purpose,
        amountKobo: payment.amountKobo,
      });
    });
  }

  private async payable(paymentId: string, payerId: string, lock = false): Promise<Payment> {
    const payment = lock
      ? await this.deps.payments.lock(paymentId)
      : await this.deps.payments.find(paymentId);
    if (!payment) throw new NotFoundError('Payment');
    if (payment.payerId !== payerId) throw paymentNotYours();
    if (payment.status === 'submitted') throw paymentAwaitingReview();
    if (!isOpen(payment)) throw paymentClosed();
    return payment;
  }
}
