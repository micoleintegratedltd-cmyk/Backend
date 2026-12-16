import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EscrowAccount as EscrowAccountRow } from '../../../generated/prisma/client.js';
import { ESCROW_ACCOUNT_ID, type EscrowAccount } from '../domain/payment.js';
import type { EscrowAccountRepository } from '../domain/repositories.js';

const ESCROW_NUMBER = 'payments.escrow_account.account_number';
const ESCROW_NAME = 'payments.escrow_account.account_name';

export class PrismaEscrowAccountRepository implements EscrowAccountRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async find(): Promise<EscrowAccount | null> {
    const row = await this.db.client.escrowAccount.findUnique({ where: { id: ESCROW_ACCOUNT_ID } });
    return row ? this.toAccount(row) : null;
  }

  async save(account: EscrowAccount): Promise<EscrowAccount> {
    const data = {
      bankCode: account.bankCode,
      bankName: account.bankName,
      lastFour: account.lastFour,
      updatedBy: account.updatedBy,
      updatedAt: account.updatedAt,
      accountNumberCipher: this.cipher.encrypt(
        account.accountNumber,
        fieldContext(ESCROW_NUMBER, ESCROW_ACCOUNT_ID),
      ),
      accountNameCipher: this.cipher.encrypt(
        account.accountName,
        fieldContext(ESCROW_NAME, ESCROW_ACCOUNT_ID),
      ),
    };
    const row = await this.db.client.escrowAccount.upsert({
      where: { id: ESCROW_ACCOUNT_ID },
      create: { id: ESCROW_ACCOUNT_ID, ...data },
      update: data,
    });
    return this.toAccount(row);
  }

  private toAccount(row: EscrowAccountRow): EscrowAccount {
    return {
      bankCode: row.bankCode,
      bankName: row.bankName,
      lastFour: row.lastFour,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt,
      accountNumber: this.cipher.decrypt(
        row.accountNumberCipher,
        fieldContext(ESCROW_NUMBER, ESCROW_ACCOUNT_ID),
      ),
      accountName: this.cipher.decrypt(row.accountNameCipher, fieldContext(ESCROW_NAME, ESCROW_ACCOUNT_ID)),
    };
  }
}
