import type { RouteMount } from '../../container.js';
import type { Kobo } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import type { EscrowMovement } from './application/escrow-service.js';
import type { EarningsSummary } from './application/earnings-service.js';
import type { PaymentRequest } from './application/payment-service.js';
import { createPaymentsServices, type PaymentsDependencies } from './application/services.js';
import type { Payment } from './domain/payment.js';
import { adminPaymentRoutes, bankingRoutes, payazaWebhookRoutes, paymentRoutes } from './http/routes.js';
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
export { RECEIPT_UPLOAD } from './application/payment-service.js';
export { PayazaGateway, type PayazaConfig } from './infrastructure/payaza-gateway.js';
export { PublicBankList } from './infrastructure/public-bank-list.js';
export type { EarningsSummary } from './application/earnings-service.js';
export { accounts, outgoingByAccount, toPostingLines, type JournalDraft } from './domain/ledger.js';
export { allocateRefund } from './domain/payment.js';

export type PaymentSummary = Pick<
  Payment,
  | 'id'
  | 'reference'
  | 'jobId'
  | 'purpose'
  | 'amountKobo'
  | 'method'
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
  listForJob(jobId: string): Promise<PaymentSummary[]>;
  escrowBalance(jobId: string): Promise<Kobo>;
  release(input: EscrowMovement & { providerId: string }): Promise<boolean>;
  refund(input: EscrowMovement & { customerId: string }): Promise<boolean>;
  earnings(userId: string, from: Date): Promise<EarningsSummary>;
  hasBankAccount(userId: string): Promise<boolean>;
  // Which ways to pay are switched on: Payaza checkout, and bank transfer once the escrow account is set.
  paymentOptions(): Promise<{ checkout: boolean; bankTransfer: boolean }>;
}

export interface PaymentsModule {
  routes: RouteMount[];
  api: PaymentsApi;
  // Sends due payouts and refunds and checks on ones that went quiet. Runs on a timer.
  sweep(): Promise<void>;
}

const summary = (payment: Payment): PaymentSummary => ({
  id: payment.id,
  reference: payment.reference,
  jobId: payment.jobId,
  purpose: payment.purpose,
  amountKobo: payment.amountKobo,
  method: payment.method,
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
    listForJob: async (jobId) => (await services.payments.listForJob(jobId)).map(summary),
    escrowBalance: (jobId) => services.escrow.balance(jobId),
    release: (input) => services.escrow.release(input),
    refund: (input) => services.escrow.refund(input),
    earnings: (userId, from) => services.earnings.summary(userId, from),
    hasBankAccount: async (userId) => (await services.banking.get(userId)) !== null,
    paymentOptions: async () => ({
      checkout: services.payments.checkoutAvailable,
      bankTransfer: (await services.payments.escrowBank()) !== null,
    }),
  };

  return {
    api,
    sweep: async () => {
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
