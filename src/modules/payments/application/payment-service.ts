import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import { NotFoundError, type Clock, type Kobo, type PageCursor } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  gatewayOff,
  invalidWebhookSignature,
  paymentClosed,
  paymentNotYours,
  phoneRequired,
} from '../domain/errors.js';
import { accounts } from '../domain/ledger.js';
import {
  isOpen,
  subjectOf,
  type Payment,
  type PaymentPurpose,
  type PaymentStatus,
  type PaymentSubject,
} from '../domain/payment.js';
import type { PaymentRepository } from '../domain/repositories.js';
import type { EscrowService } from './escrow-service.js';
import type { Ledger } from './ledger.js';
import type { CollectionResult, PaymentGateway } from './ports.js';
import type { PayoutService } from './payout-service.js';

// A payment is checked with Payaza once it has been quiet this long, and again at the same gap after that.
const QUIET_MS = 10 * 60 * 1000;
// After two days we stop asking.
const CHECK_FOR_MS = 2 * 24 * 60 * 60 * 1000;

type JobPurpose = Exclude<PaymentPurpose, 'subscription' | 'order'>;

// Job payments are always deposits or top-ups.
function jobPurpose(payment: Payment): JobPurpose {
  if (payment.purpose !== 'deposit' && payment.purpose !== 'top_up') {
    throw new Error(`Job payment ${payment.id} has the wrong purpose.`);
  }
  return payment.purpose;
}

type ReceivedMoney = Pick<CollectionResult, 'amountKobo' | 'providerReference' | 'channel'>;

export interface PaymentRequest {
  jobId: string;
  payerId: string;
  purpose: JobPurpose;
  amountKobo: Kobo;
  description: string;
}

// A customer paying a shop order.
export interface OrderPaymentRequest {
  orderId: string;
  payerId: string;
  amountKobo: Kobo;
  description: string;
}

// A business paying a premium plan invoice.
export interface InvoicePaymentRequest {
  invoiceId: string;
  payerId: string;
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
      return payments.create({ ...input, invoiceId: null, orderId: null, createdAt: clock.now() });
    });
  }

  // Asks the business to pay an invoice. Any older unpaid request for the same invoice is cancelled first.
  async requestForInvoice(input: InvoicePaymentRequest): Promise<Payment> {
    const { db, payments, clock } = this.deps;
    return db.transaction(async () => {
      await payments.cancelOpenForInvoice(input.invoiceId);
      return payments.create({
        ...input,
        jobId: null,
        orderId: null,
        purpose: 'subscription',
        createdAt: clock.now(),
      });
    });
  }

  cancelOpen(jobId: string): Promise<number> {
    return this.deps.payments.cancelOpen(jobId);
  }

  cancelOpenForInvoice(invoiceId: string): Promise<number> {
    return this.deps.payments.cancelOpenForInvoice(invoiceId);
  }

  // Asks the customer to pay a shop order into its escrow. Any older unpaid request for it is cancelled first.
  async requestForOrder(input: OrderPaymentRequest): Promise<Payment> {
    const { db, payments, clock } = this.deps;
    return db.transaction(async () => {
      await payments.cancelOpenForOrder(input.orderId);
      return payments.create({
        ...input,
        jobId: null,
        invoiceId: null,
        purpose: 'order',
        createdAt: clock.now(),
      });
    });
  }

  cancelOpenForOrder(orderId: string): Promise<number> {
    return this.deps.payments.cancelOpenForOrder(orderId);
  }

  find(paymentId: string): Promise<Payment | null> {
    return this.deps.payments.find(paymentId);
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
    // The payer's phone goes to Payaza with the payment, so it has to be one they have verified.
    if (!payer?.phone || !payer.phoneVerified) throw phoneRequired();
    const [firstName = '', ...rest] = payer.fullName.split(' ');
    const customer = { email: payer.email, firstName, lastName: rest.join(' '), phone: payer.phone };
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

  listRecent(filter: {
    status?: PaymentStatus;
    purpose?: PaymentPurpose;
    before?: PageCursor;
    limit: number;
  }): Promise<Payment[]> {
    return this.deps.payments.recent(filter);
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

  // Records money that reached Payaza and decides what happens to it. Job money goes into the job's escrow and
  // invoice money into AskMico's revenue. A full payment stays there and anything paid on top goes back. A
  // short payment goes back and the payer is asked for the full amount again. Money for a request that was
  // replaced or withdrawn all goes back. Safe to call more than once.
  private async receive(paymentId: string, money: ReceivedMoney): Promise<void> {
    const { db, payments, ledger, escrow, clock, logger } = this.deps;
    await db.transaction(async () => {
      const payment = await payments.lock(paymentId);
      if (!payment || payment.receivedKobo !== null) return;
      const subject = subjectOf(payment);
      const holding =
        subject.kind === 'job'
          ? accounts.escrow(subject.jobId)
          : subject.kind === 'order'
            ? accounts.escrow(subject.orderId)
            : accounts.platformRevenue();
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
        movements: [{ from: accounts.collections(), to: holding, amount: received }],
      });

      const kept = wanted && !short ? payment.amountKobo : 0;
      if (received > kept) {
        await escrow.refund({
          jobId: payment.jobId,
          from: holding,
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
      if (short) return this.askAgain(payment, subject, received);
      await this.announcePaid(payment, subject);
    });
  }

  // A short payment was sent back: ask for the full amount again on a fresh request.
  private async askAgain(payment: Payment, subject: PaymentSubject, received: Kobo): Promise<void> {
    const base = {
      payerId: payment.payerId,
      amountKobo: payment.amountKobo,
      description: payment.description,
    };
    const fresh =
      subject.kind === 'invoice'
        ? await this.requestForInvoice({ ...base, invoiceId: subject.invoiceId })
        : subject.kind === 'order'
          ? await this.requestForOrder({ ...base, orderId: subject.orderId })
          : await this.request({ ...base, jobId: subject.jobId, purpose: jobPurpose(payment) });
    await this.deps.events.publish('payments.payment_short', {
      paymentId: payment.id,
      newPaymentId: fresh.id,
      jobId: payment.jobId,
      invoiceId: payment.invoiceId,
      orderId: payment.orderId,
      payerId: payment.payerId,
      expectedKobo: payment.amountKobo,
      receivedKobo: received,
    });
  }

  private async announcePaid(payment: Payment, subject: PaymentSubject): Promise<void> {
    const { events } = this.deps;
    if (subject.kind === 'invoice') {
      await events.publish('payments.invoice_paid', {
        paymentId: payment.id,
        invoiceId: subject.invoiceId,
        payerId: payment.payerId,
        amountKobo: payment.amountKobo,
      });
      return;
    }
    if (subject.kind === 'order') {
      await events.publish('payments.order_paid', {
        paymentId: payment.id,
        orderId: subject.orderId,
        payerId: payment.payerId,
        amountKobo: payment.amountKobo,
      });
      return;
    }
    await events.publish('payments.payment_received', {
      paymentId: payment.id,
      jobId: subject.jobId,
      payerId: payment.payerId,
      purpose: jobPurpose(payment),
      amountKobo: payment.amountKobo,
    });
  }

  private async payable(paymentId: string, payerId: string): Promise<Payment> {
    const payment = await this.get(paymentId, payerId);
    if (!isOpen(payment)) throw paymentClosed();
    return payment;
  }
}
