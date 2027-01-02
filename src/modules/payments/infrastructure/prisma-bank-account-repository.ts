import { fieldContext, type BlindIndex, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { BankAccount as BankAccountRow } from '../../../generated/prisma/client.js';
import type { BankAccount } from '../domain/payment.js';
import type { BankAccountRepository } from '../domain/repositories.js';

const BANK_NUMBER = 'payments.bank_accounts.account_number';
const BANK_NAME = 'payments.bank_accounts.account_name';
const ACCOUNT_KEY = 'payments.bank_accounts.account';

export class PrismaBankAccountRepository implements BankAccountRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
    private readonly blindIndex: BlindIndex,
  ) {}

  private key(bankCode: string, accountNumber: string) {
    return this.blindIndex.compute(ACCOUNT_KEY, `${bankCode}:${accountNumber}`);
  }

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
      accountKey: this.key(account.bankCode, account.accountNumber),
    };
    const row = await this.db.client.bankAccount.upsert({
      where: { userId: account.userId },
      create: { userId: account.userId, ...data },
      update: data,
    });
    return this.toAccount(row);
  }

  async shared(): Promise<{ key: string; userIds: string[] }[]> {
    const client = this.db.client;
    // Accounts saved before fingerprints existed get theirs, without counting as a change to the account.
    const missing = await client.bankAccount.findMany({ where: { accountKey: null }, take: 500 });
    for (const row of missing) {
      const account = this.toAccount(row);
      await client.bankAccount.update({
        where: { userId: row.userId },
        data: { accountKey: this.key(account.bankCode, account.accountNumber), updatedAt: row.updatedAt },
      });
    }
    const rows = await client.$queryRaw<{ key: string; user_ids: string[] }[]>`
      SELECT encode(account_key, 'hex') AS key, array_agg(user_id ORDER BY created_at) AS user_ids
      FROM payments.bank_accounts
      WHERE account_key IS NOT NULL
      GROUP BY account_key
      HAVING count(*) > 1`;
    return rows.map((row) => ({ key: row.key, userIds: row.user_ids }));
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
