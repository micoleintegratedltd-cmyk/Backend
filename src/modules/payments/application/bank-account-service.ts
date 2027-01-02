import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import { bankLookupFailed, gatewayOff, unknownBank } from '../domain/errors.js';
import type { BankAccount } from '../domain/payment.js';
import type { BankAccountRepository } from '../domain/repositories.js';
import type { PayoutService } from './payout-service.js';
import type { Bank, BankDirectory, PaymentGateway } from './ports.js';

const BANK_LIST_TTL_MS = 6 * 60 * 60 * 1000;

const byName = (banks: Bank[]) => [...banks].sort((a, b) => a.name.localeCompare(b.name));

// The bank account a user is paid into. We check the name with the bank before saving it.
export class BankAccountService {
  private banks: { list: Bank[]; loadedAt: number } | null = null;

  constructor(
    private readonly db: Database,
    private readonly accounts: BankAccountRepository,
    private readonly payouts: PayoutService,
    private readonly gateway: PaymentGateway | null,
    private readonly events: EventBus,
    private readonly clock: Clock,
    // Only set while Payaza is in test mode. In live mode the codes must be Payaza's own.
    private readonly fallbackBanks: BankDirectory | null,
  ) {}

  // Payaza's list is kept for a few hours. The backup list is not kept, so Payaza is tried again next time.
  async listBanks(): Promise<Bank[]> {
    if (!this.gateway) throw gatewayOff();
    const now = this.clock.now().getTime();
    if (this.banks && now - this.banks.loadedAt <= BANK_LIST_TTL_MS) return this.banks.list;
    try {
      const list = byName(await this.gateway.listBanks());
      this.banks = { list, loadedAt: now };
      return list;
    } catch (err) {
      if (!this.fallbackBanks) throw err;
      return byName(await this.fallbackBanks.listBanks());
    }
  }

  // Looks up the name on the account so the user can confirm it's theirs.
  async lookup(bankCode: string, accountNumber: string) {
    const bank = await this.bank(bankCode);
    const found = await this.gateway!.lookupAccount(bank.code, accountNumber);
    if (!found) throw bankLookupFailed();
    return { bankCode: bank.code, bankName: bank.name, accountNumber, accountName: found.accountName };
  }

  get(userId: string): Promise<BankAccount | null> {
    return this.accounts.find(userId);
  }

  shared(): Promise<{ key: string; userIds: string[] }[]> {
    return this.accounts.shared();
  }

  // Saves the account after checking it again with the bank, then sends any payouts that were waiting.
  async save(userId: string, bankCode: string, accountNumber: string): Promise<BankAccount> {
    const details = await this.lookup(bankCode, accountNumber);
    return this.db.transaction(async () => {
      const previous = await this.accounts.find(userId);
      const account = await this.accounts.save({
        userId,
        ...details,
        lastFour: accountNumber.slice(-4),
        verifiedAt: this.clock.now(),
      });
      await this.payouts.attachBank(userId, account);
      await this.events.publish('payments.bank_account_changed', {
        userId,
        bankName: account.bankName,
        lastFour: account.lastFour,
        replaced: previous !== null,
      });
      return account;
    });
  }

  private async bank(code: string): Promise<Bank> {
    const bank = (await this.listBanks()).find((item) => item.code === code);
    if (!bank) throw unknownBank();
    return bank;
  }
}
