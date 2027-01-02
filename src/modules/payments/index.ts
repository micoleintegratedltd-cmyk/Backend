import type { RouteMount } from '../../container.js';
import type { Kobo } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import type { EscrowMovement, EscrowRefund } from './application/escrow-service.js';
import type { EarningsService, EarningsSummary } from './application/earnings-service.js';
import { toPayoutView } from './application/views.js';
import type {
  InvoicePaymentRequest,
  OrderPaymentRequest,
  PaymentRequest,
} from './application/payment-service.js';
import { createPaymentsServices, type PaymentsDependencies } from './application/services.js';
import type { Payment } from './domain/payment.js';
import { adminPaymentRoutes, bankingRoutes, payazaWebhookRoutes, paymentRoutes } from './http/routes.js';
import { accounts } from './domain/ledger.js';
import './domain/events.js';

export type {
  PaymentGateway,
  Bank,
  BankDirectory,
  CheckoutRequest,
  PayoutRequest,
  PayoutResult,
  GatewayNotice,
} from './application/ports.js';
export { PayazaGateway, type PayazaConfig } from './infrastructure/payaza-gateway.js';
export { PublicBankList } from './infrastructure/public-bank-list.js';
export type { EarningsSummary } from './application/earnings-service.js';
export { accounts, outgoingByAccount, toPostingLines, type JournalDraft } from './domain/ledger.js';
export { allocateRefund } from './domain/payment.js';
export { toStatementCsv } from './application/views.js';

export type PaymentSummary = Pick<
  Payment,
  | 'id'
  | 'reference'
  | 'jobId'
  | 'invoiceId'
  | 'orderId'
  | 'purpose'
  | 'amountKobo'
  | 'status'
  | 'channel'
  | 'settledAt'
  | 'createdAt'
>;

// What other modules can ask the payments module to do with money.
export interface PaymentsApi {
  // Asks the customer to pay. Replaces any older unpaid request for the same job.
  request(input: PaymentRequest): Promise<PaymentSummary>;
  cancelOpen(jobId: string): Promise<void>;
  // Asks a business to pay a premium plan invoice. Replaces any older unpaid request for the same invoice.
  requestForInvoice(input: InvoicePaymentRequest): Promise<PaymentSummary>;
  cancelOpenForInvoice(invoiceId: string): Promise<void>;
  find(paymentId: string): Promise<PaymentSummary | null>;
  // Shop orders: the customer pays into the order's escrow, the vendor is paid from it, and refunds go
  // back onto the payment they came from.
  requestForOrder(input: OrderPaymentRequest): Promise<PaymentSummary>;
  cancelOpenForOrder(orderId: string): Promise<void>;
  orderEscrow(orderId: string): Promise<Kobo>;
  releaseOrder(input: {
    orderId: string;
    vendorId: string;
    amountKobo: Kobo;
    reference: string;
    memo: string;
  }): Promise<boolean>;
  refundOrder(input: {
    orderId: string;
    customerId: string;
    paymentId: string;
    amountKobo: Kobo;
    reference: string;
    memo: string;
  }): Promise<boolean>;
  listForJob(jobId: string): Promise<PaymentSummary[]>;
  escrowBalance(jobId: string): Promise<Kobo>;
  release(input: EscrowMovement & { providerId: string }): Promise<boolean>;
  refund(input: EscrowRefund): Promise<boolean>;
  earnings(userId: string, from: Date): Promise<EarningsSummary>;
  // The provider's money for one Lagos month, like 2026-12.
  statement(userId: string, month: string): ReturnType<EarningsService['statement']>;
  // Transfers to the user's bank, newest first.
  payouts(userId: string): Promise<ReturnType<typeof toPayoutView>[]>;
  // Per job: what the provider was paid and AskMico's fee, for releases between the two dates.
  releasedByJob(
    providerId: string,
    range: { from: Date; to: Date },
  ): Promise<{ jobId: string; earnedKobo: Kobo; feeKobo: Kobo }[]>;
  // Money still held in escrow across these jobs.
  escrowTotal(jobIds: string[]): Promise<Kobo>;
  hasBankAccount(userId: string): Promise<boolean>;
  // Users who saved the same bank account, one group per account. The key stands for the account without
  // showing it.
  sharedBankAccounts(): Promise<{ key: string; userIds: string[] }[]>;
  // Whether customers can pay right now, which needs Payaza to be set up.
  checkoutAvailable(): boolean;
}

export interface PaymentsModule {
  routes: RouteMount[];
  api: PaymentsApi;
  // Sends due payouts and refunds and checks on payments, payouts and refunds that went quiet. Runs on a
  // timer.
  sweep(): Promise<void>;
}

const summary = (payment: Payment): PaymentSummary => ({
  id: payment.id,
  reference: payment.reference,
  jobId: payment.jobId,
  invoiceId: payment.invoiceId,
  orderId: payment.orderId,
  purpose: payment.purpose,
  amountKobo: payment.amountKobo,
  status: payment.status,
  channel: payment.channel,
  settledAt: payment.settledAt,
  createdAt: payment.createdAt,
});

export function createPaymentsModule(deps: PaymentsDependencies & { guards: AuthGuards }): PaymentsModule {
  const services = createPaymentsServices(deps);

  const api: PaymentsApi = {
    request: async (input) => summary(await services.payments.request(input)),
    cancelOpen: async (jobId) => {
      await services.payments.cancelOpen(jobId);
    },
    requestForInvoice: async (input) => summary(await services.payments.requestForInvoice(input)),
    cancelOpenForInvoice: async (invoiceId) => {
      await services.payments.cancelOpenForInvoice(invoiceId);
    },
    find: async (paymentId) => {
      const payment = await services.payments.find(paymentId);
      return payment ? summary(payment) : null;
    },
    requestForOrder: async (input) => summary(await services.payments.requestForOrder(input)),
    cancelOpenForOrder: async (orderId) => {
      await services.payments.cancelOpenForOrder(orderId);
    },
    orderEscrow: (orderId) => services.escrow.balance(orderId),
    releaseOrder: (input) => services.escrow.releaseOrder(input),
    refundOrder: ({ orderId, ...input }) =>
      services.escrow.refund({ ...input, jobId: null, from: accounts.escrow(orderId) }),
    listForJob: async (jobId) => (await services.payments.listForJob(jobId)).map(summary),
    escrowBalance: (jobId) => services.escrow.balance(jobId),
    release: (input) => services.escrow.release(input),
    refund: (input) => services.escrow.refund(input),
    earnings: (userId, from) => services.earnings.summary(userId, from),
    statement: (userId, month) => services.earnings.statement(userId, month),
    payouts: async (userId) =>
      (await services.payouts.listForRecipient(userId)).map((payout) => toPayoutView(payout)),
    releasedByJob: (providerId, range) => services.ledger.repository.releasedByJob(providerId, range),
    escrowTotal: (jobIds) => services.ledger.repository.escrowTotal(jobIds),
    hasBankAccount: async (userId) => (await services.banking.get(userId)) !== null,
    sharedBankAccounts: () => services.banking.shared(),
    checkoutAvailable: () => services.payments.checkoutAvailable,
  };

  return {
    api,
    sweep: async () => {
      await services.payments.checkQuiet();
      await services.payouts.sweep();
      await services.escrow.sweep();
    },
    routes: [
      {
        path: '/webhooks/payaza',
        router: payazaWebhookRoutes(services),
        bodyLimit: '1mb',
        keepRawBody: true,
      },
      { path: '/payments', router: paymentRoutes(services, deps.guards) },
      { path: '/banking', router: bankingRoutes(services, deps.guards) },
      { path: '/admin/payments', router: adminPaymentRoutes(services, deps.guards) },
    ],
  };
}
