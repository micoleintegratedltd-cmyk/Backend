import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { NotFoundError, type Clock, type Kobo } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { gatewayOff, invalidWebhookSignature, paymentClosed, paymentNotYours } from '../domain/errors.js';
import { accounts } from '../domain/ledger.js';
import { isOpen, type Payment, type PaymentPurpose, type PaymentStatus } from '../domain/payment.js';
import type { PaymentRepository } from '../domain/repositories.js';
import type { EscrowService } from './escrow-service.js';
import type { Ledger } from './ledger.js';
import type { CollectionResult, PaymentGateway } from './ports.js';
import type { PayoutService } from './payout-service.js';

// A payment is checked with Payaza once it has been quiet this long, and again at the same gap after that.
const QUIET_MS = 10 * 60 * 1000;
// After two days we stop asking.
const CHECK_FOR_MS = 2 * 24 * 60 * 60 * 1000;

type ReceivedMoney = Pick<CollectionResult, 'amountKobo' | 'providerReference' | 'channel'>;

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
  escrow: EscrowService;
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
    const { gateway } = this.deps;
    const payment = await this.get(paymentId, payerId);
    if (payment.status !== 'pending') return payment;
    if (!gateway) throw gatewayOff();
    await this.check(gateway, payment);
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
      if (notice.status === 'succeeded') await this.receive(payment.id, notice);
    } else if (notice.kind === 'payout') {
      await payouts.applyResult(notice.reference, notice.status, notice.message);
    }
  }

  // Asks Payaza about payments we haven't heard back on, in case the webhook and the app both missed them.
  // Replaced requests are checked too, since a customer can still finish a checkout they opened earlier.
  async checkQuiet(): Promise<void> {
    const { gateway, payments, clock, logger } = this.deps;
    if (!gateway) return;
    const now = clock.now().getTime();
    const due = await payments.dueForCheck({
      createdAfter: new Date(now - CHECK_FOR_MS),
      createdBefore: new Date(now - QUIET_MS),
      checkedBefore: new Date(now - QUIET_MS),
      limit: 20,
    });
    for (const payment of due) {
      await payments.update(payment.id, { checkedAt: clock.now() });
      try {
        await this.check(gateway, payment);
      } catch (err) {
        logger.warn({ err, paymentId: payment.id }, 'payment check failed');
      }
    }
  }

  private async check(gateway: PaymentGateway, payment: Payment): Promise<void> {
    const result = await gateway.findCollection(payment.reference);
    if (result.status === 'succeeded') await this.receive(payment.id, result);
  }

  // Records money that reached Payaza and decides what happens to it. All of it goes into the job's escrow
  // first. A full payment stays there and anything paid on top goes back. A short payment goes back and
  // the customer is asked for the full amount again. Money for a request that was replaced or withdrawn
  // all goes back. Safe to call more than once.
  private async receive(paymentId: string, money: ReceivedMoney): Promise<void> {
    const { db, payments, ledger, escrow, events, clock, logger } = this.deps;
    await db.transaction(async () => {
      const payment = await payments.lock(paymentId);
      if (!payment || payment.receivedKobo !== null) return;
      const received = money.amountKobo ?? payment.amountKobo;
      const wanted = isOpen(payment);
      const short = wanted && received < payment.amountKobo;
      await payments.update(paymentId, {
        status: !wanted ? payment.status : short ? 'underpaid' : 'succeeded',
        receivedKobo: received,
        settledAt: clock.now(),
        providerReference: money.providerReference ?? payment.providerReference,
        channel: money.channel ?? payment.channel,
      });
      await ledger.post({
        kind: 'collection',
        reference: `collect:${payment.id}`,
        jobId: payment.jobId,
        memo: payment.description,
        movements: [{ from: accounts.collections(), to: accounts.escrow(payment.jobId), amount: received }],
      });

      const kept = wanted && !short ? payment.amountKobo : 0;
      if (received > kept) {
        await escrow.refund({
          jobId: payment.jobId,
          customerId: payment.payerId,
          paymentId: payment.id,
          amountKobo: received - kept,
          reference: `payment:${payment.id}:return`,
          memo: !wanted ? 'Paid on a closed request' : short ? 'Short payment' : 'Paid more than asked',
        });
      }

      if (!wanted) {
        logger.warn({ paymentId, received }, 'money arrived for a closed payment request and was sent back');
        return;
      }
      if (short) {
        const fresh = await this.request({
          jobId: payment.jobId,
          payerId: payment.payerId,
          purpose: payment.purpose,
          amountKobo: payment.amountKobo,
          description: payment.description,
        });
        await events.publish('payments.payment_short', {
          paymentId,
          newPaymentId: fresh.id,
          jobId: payment.jobId,
          payerId: payment.payerId,
          expectedKobo: payment.amountKobo,
          receivedKobo: received,
        });
        return;
      }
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
