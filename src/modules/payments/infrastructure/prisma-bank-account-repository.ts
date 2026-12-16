import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { BankAccount as BankAccountRow } from '../../../generated/prisma/client.js';
import type { BankAccount } from '../domain/payment.js';
import type { BankAccountRepository } from '../domain/repositories.js';

const BANK_NUMBER = 'payments.bank_accounts.account_number';
const BANK_NAME = 'payments.bank_accounts.account_name';

export class PrismaBankAccountRepository implements BankAccountRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async find(userId: string): Promise<BankAccount | null> {
    const row = await this.db.client.bankAccount.findUnique({ where: { userId } });
    return row ? this.toAccount(row) : null;
  }

  async save(account: BankAccount): Promise<BankAccount> {
    const data = {
      bankCode: account.bankCode,
      bankName: account.bankName,
      lastFour: account.lastFour,
      verifiedAt: account.verifiedAt,
      accountNumberCipher: this.cipher.encrypt(
        account.accountNumber,
        fieldContext(BANK_NUMBER, account.userId),
      ),
      accountNameCipher: this.cipher.encrypt(account.accountName, fieldContext(BANK_NAME, account.userId)),
    };
    const row = await this.db.client.bankAccount.upsert({
      where: { userId: account.userId },
      create: { userId: account.userId, ...data },
      update: data,
    });
    return this.toAccount(row);
  }

  private toAccount(row: BankAccountRow): BankAccount {
    return {
      userId: row.userId,
      bankCode: row.bankCode,
      bankName: row.bankName,
      lastFour: row.lastFour,
      verifiedAt: row.verifiedAt,
      accountNumber: this.cipher.decrypt(row.accountNumberCipher, fieldContext(BANK_NUMBER, row.userId)),
      accountName: this.cipher.decrypt(row.accountNameCipher, fieldContext(BANK_NAME, row.userId)),
    };
  }
}
