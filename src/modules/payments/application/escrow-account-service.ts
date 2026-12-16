import type { DecisionLog } from '../../../shared/audit/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { ESCROW_ACCOUNT_ID, type EscrowAccount } from '../domain/payment.js';
import type { EscrowAccountRepository } from '../domain/repositories.js';
import type { BankAccountService } from './bank-account-service.js';

// AskMico's own bank account that customers pay into by transfer. Bank transfer is offered only once an admin
// has set it.
export class EscrowAccountService {
  constructor(
    private readonly db: Database,
    private readonly accounts: EscrowAccountRepository,
    private readonly banking: BankAccountService,
    private readonly decisions: DecisionLog,
    private readonly clock: Clock,
  ) {}

  get(): Promise<EscrowAccount | null> {
    return this.accounts.find();
  }

  // Checks the account name with the bank, saves it, and signs the change into the decision log.
  async set(adminId: string, bankCode: string, accountNumber: string): Promise<EscrowAccount> {
    const details = await this.banking.lookup(bankCode, accountNumber);
    return this.db.transaction(async () => {
      const previous = await this.accounts.find();
      const account = await this.accounts.save({
        ...details,
        lastFour: accountNumber.slice(-4),
        updatedBy: adminId,
        updatedAt: this.clock.now(),
      });
      await this.decisions.record({
        adminId,
        action: 'payments.escrow_account_changed',
        subjectType: 'escrow_account',
        subjectId: ESCROW_ACCOUNT_ID,
        details: {
          bankName: account.bankName,
          lastFour: account.lastFour,
          previous: previous ? { bankName: previous.bankName, lastFour: previous.lastFour } : null,
        },
      });
      return account;
    });
  }
}
