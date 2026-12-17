import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { gatewayOff, invalidWebhookSignature, paymentClosed, paymentNotYours } from '../domain/errors.js';
import { accounts } from '../domain/ledger.js';
import { isOpen, type Payment, type PaymentPurpose, type PaymentStatus } from '../domain/payment.js';
import type { PaymentRepository } from '../domain/repositories.js';
import type { Ledger } from './ledger.js';
import type { PaymentGateway } from './ports.js';
import type { PayoutService } from './payout-service.js';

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
  identity: IdentityApi;
  events: EventBus;
  clock: Clock;
  logger: Logger;
  payouts: PayoutService;
  // The frontend's address. Payaza sends the customer back to its payment page after checkout.
  appUrl: string;
}

// Collects customers' money into escrow through Payaza's checkout.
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

  get checkoutAvailable(): boolean {
    return this.deps.gateway !== null;
  }

  // Gets the payment ready for Payaza's checkout window and returns what the app needs to open it.
  async startCheckout(paymentId: string, payerId: string) {
    const { gateway, identity } = this.deps;
    if (!gateway) throw gatewayOff();
    const payment = await this.payable(paymentId, payerId);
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
    if (payment.status !== 'pending') return payment;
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
      });
    }
    return this.get(paymentId);
  }

  listRecent(filter: { status?: PaymentStatus }): Promise<Payment[]> {
    return this.deps.payments.recent({ ...filter, limit: 100 });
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
      });
    } else if (notice.kind === 'payout') {
      await payouts.applyResult(notice.reference, notice.status, notice.message);
    }
  }

  // Puts the payment's money into the job's escrow. Safe to call more than once.
  private async settle(
    paymentId: string,
    details: { providerReference: string | null; channel: string | null },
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

  private async payable(paymentId: string, payerId: string): Promise<Payment> {
    const payment = await this.get(paymentId, payerId);
    if (!isOpen(payment)) throw paymentClosed();
    return payment;
  }
}
