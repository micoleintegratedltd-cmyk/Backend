import type { DecisionLog } from '../../../shared/audit/index.js';
import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { PrismaLedgerRepository } from '../infrastructure/prisma-ledger-repository.js';
import { PrismaBankAccountRepository } from '../infrastructure/prisma-bank-account-repository.js';
import { PrismaCardRefundRepository } from '../infrastructure/prisma-card-refund-repository.js';
import { PrismaFeeRateRepository } from '../infrastructure/prisma-fee-rate-repository.js';
import { PrismaPaymentRepository } from '../infrastructure/prisma-payment-repository.js';
import { PrismaPayoutRepository } from '../infrastructure/prisma-payout-repository.js';
import { BankAccountService } from './bank-account-service.js';
import { EarningsService } from './earnings-service.js';
import { EscrowService } from './escrow-service.js';
import { FeeService } from './fee-service.js';
import { Ledger } from './ledger.js';
import { PaymentService } from './payment-service.js';
import { PayoutService } from './payout-service.js';
import type { BankDirectory, PaymentGateway } from './ports.js';

export interface PaymentsDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  identity: IdentityApi;
  // Null when online payments are switched off.
  gateway: PaymentGateway | null;
  // A backup bank list for when Payaza's own list fails. Null in live mode.
  fallbackBanks: BankDirectory | null;
  decisions: DecisionLog;
  appUrl: string;
}

export interface PaymentsServices {
  ledger: Ledger;
  payments: PaymentService;
  payouts: PayoutService;
  escrow: EscrowService;
  banking: BankAccountService;
  earnings: EarningsService;
  fees: FeeService;
}

export function createPaymentsServices(deps: PaymentsDependencies): PaymentsServices {
  const { db, crypto, clock, events, logger, gateway } = deps;
  const ledger = new Ledger(new PrismaLedgerRepository(db), clock);
  const paymentRepo = new PrismaPaymentRepository(db);
  const payoutRepo = new PrismaPayoutRepository(db, crypto.cipher);
  const bankAccounts = new PrismaBankAccountRepository(db, crypto.cipher, crypto.blindIndex);
  const payouts = new PayoutService({
    db,
    payouts: payoutRepo,
    bankAccounts,
    ledger,
    gateway,
    events,
    clock,
    logger,
    decisions: deps.decisions,
  });
  const banking = new BankAccountService(
    db,
    bankAccounts,
    payouts,
    gateway,
    events,
    clock,
    deps.fallbackBanks,
  );
  const fees = new FeeService({
    db,
    rates: new PrismaFeeRateRepository(db),
    identity: deps.identity,
    decisions: deps.decisions,
  });
  const escrow = new EscrowService({
    db,
    ledger,
    payments: paymentRepo,
    cardRefunds: new PrismaCardRefundRepository(db),
    payouts,
    gateway,
    events,
    clock,
    logger,
    fees,
  });
  return {
    ledger,
    payouts,
    payments: new PaymentService({
      db,
      payments: paymentRepo,
      ledger,
      gateway,
      identity: deps.identity,
      events,
      clock,
      logger,
      payouts,
      escrow,
      appUrl: deps.appUrl,
    }),
    escrow,
    banking,
    earnings: new EarningsService(ledger, payoutRepo, clock),
    fees,
  };
}
