import type { DecisionLog } from '../../../shared/audit/index.js';
import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { PrismaLedgerRepository } from '../infrastructure/prisma-ledger-repository.js';
import { PrismaBankAccountRepository } from '../infrastructure/prisma-bank-account-repository.js';
import { PrismaCardRefundRepository } from '../infrastructure/prisma-card-refund-repository.js';
import { PrismaEscrowAccountRepository } from '../infrastructure/prisma-escrow-account-repository.js';
import { PrismaPaymentRepository } from '../infrastructure/prisma-payment-repository.js';
import { PrismaPayoutRepository } from '../infrastructure/prisma-payout-repository.js';
import { BankAccountService } from './bank-account-service.js';
import { EarningsService } from './earnings-service.js';
import { EscrowAccountService } from './escrow-account-service.js';
import { EscrowService } from './escrow-service.js';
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
  uploads: Uploads;
  identity: IdentityApi;
  // Null when online payments are switched off. Bank transfers still work.
  gateway: PaymentGateway | null;
  // A backup bank list for when Payaza's own list fails. Null in live mode.
  fallbackBanks: BankDirectory | null;
  commissionPercent: number;
  decisions: DecisionLog;
  appUrl: string;
}

export interface PaymentsServices {
  ledger: Ledger;
  payments: PaymentService;
  payouts: PayoutService;
  escrow: EscrowService;
  banking: BankAccountService;
  escrowAccount: EscrowAccountService;
  earnings: EarningsService;
}

export function createPaymentsServices(deps: PaymentsDependencies): PaymentsServices {
  const { db, crypto, clock, events, logger, gateway } = deps;
  const ledger = new Ledger(new PrismaLedgerRepository(db), clock);
  const paymentRepo = new PrismaPaymentRepository(db);
  const payoutRepo = new PrismaPayoutRepository(db, crypto.cipher);
  const bankAccounts = new PrismaBankAccountRepository(db, crypto.cipher);
  const escrowAccounts = new PrismaEscrowAccountRepository(db, crypto.cipher);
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
  return {
    ledger,
    payouts,
    payments: new PaymentService({
      db,
      payments: paymentRepo,
      ledger,
      gateway,
      escrowAccounts,
      uploads: deps.uploads,
      identity: deps.identity,
      events,
      clock,
      logger,
      payouts,
      decisions: deps.decisions,
      appUrl: deps.appUrl,
    }),
    escrow: new EscrowService({
      db,
      ledger,
      payments: paymentRepo,
      cardRefunds: new PrismaCardRefundRepository(db),
      payouts,
      gateway,
      events,
      clock,
      logger,
      commissionPercent: deps.commissionPercent,
    }),
    banking,
    escrowAccount: new EscrowAccountService(db, escrowAccounts, banking, deps.decisions, clock),
    earnings: new EarningsService(ledger, payoutRepo, clock),
  };
}
