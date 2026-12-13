import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, type Kobo } from '../../../shared/kernel/index.js';
import type {
  BankAccount as BankAccountRow,
  CardRefund as CardRefundRow,
  Payment as PaymentRow,
  Payout as PayoutRow,
} from '../../../generated/prisma/client.js';
import type {
  BankAccount,
  BankSnapshot,
  CardRefund,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Payout,
  PayoutStatus,
} from '../domain/payment.js';
import type {
  BankAccountRepository,
  CardRefundRepository,
  NewPayment,
  NewPayout,
  PaymentRepository,
  PayoutRepository,
} from '../domain/repositories.js';

const BANK_NUMBER = 'payments.bank_accounts.account_number';
const BANK_NAME = 'payments.bank_accounts.account_name';
const PAYOUT_NUMBER = 'payments.payouts.account_number';
const PAYOUT_NAME = 'payments.payouts.account_name';

const toPayment = (row: PaymentRow): Payment => ({ ...row, amountKobo: fromBigInt(row.amountKobo) });

export class PrismaPaymentRepository implements PaymentRepository {
  constructor(private readonly db: Database) {}

  async create(payment: NewPayment): Promise<Payment> {
    const id = newId();
    const row = await this.db.client.payment.create({
      data: {
        ...payment,
        id,
        reference: `ASK${id.replaceAll('-', '')}`,
        amountKobo: BigInt(payment.amountKobo),
      },
    });
    return toPayment(row);
  }

  async find(paymentId: string): Promise<Payment | null> {
    const row = await this.db.client.payment.findUnique({ where: { id: paymentId } });
    return row ? toPayment(row) : null;
  }

  async findByReference(reference: string): Promise<Payment | null> {
    const row = await this.db.client.payment.findUnique({ where: { reference } });
    return row ? toPayment(row) : null;
  }

  async lock(paymentId: string): Promise<Payment | null> {
    await this.db.client.$queryRaw`SELECT id FROM payments.payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
    return this.find(paymentId);
  }

  async update(paymentId: string, changes: Partial<Omit<Payment, 'id' | 'reference' | 'jobId'>>) {
    const { amountKobo, ...rest } = changes;
    const row = await this.db.client.payment.update({
      where: { id: paymentId },
      data: { ...rest, ...(amountKobo !== undefined ? { amountKobo: BigInt(amountKobo) } : {}) },
    });
    return toPayment(row);
  }

  async listForJob(jobId: string): Promise<Payment[]> {
    const rows = await this.db.client.payment.findMany({ where: { jobId }, orderBy: { createdAt: 'asc' } });
    return rows.map(toPayment);
  }

  async listForPayer(payerId: string, limit: number): Promise<Payment[]> {
    const rows = await this.db.client.payment.findMany({
      where: { payerId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toPayment);
  }

  async listByStatus(status: PaymentStatus, method: PaymentMethod | null, limit: number) {
    const rows = await this.db.client.payment.findMany({
      where: { status, ...(method ? { method } : {}) },
      orderBy: { submittedAt: 'asc' },
      take: limit,
    });
    return rows.map(toPayment);
  }

  async recent(filter: { status?: PaymentStatus; method?: PaymentMethod; limit: number }) {
    const rows = await this.db.client.payment.findMany({
      where: { status: filter.status, method: filter.method },
      orderBy: { createdAt: 'desc' },
      take: filter.limit,
    });
    return rows.map(toPayment);
  }

  async cancelOpen(jobId: string): Promise<number> {
    const { count } = await this.db.client.payment.updateMany({
      where: { jobId, status: 'pending' },
      data: { status: 'cancelled' },
    });
    return count;
  }

  async refundedByPayment(paymentIds: string[]): Promise<Map<string, Kobo>> {
    if (paymentIds.length === 0) return new Map();
    const [cards, payouts] = await Promise.all([
      this.db.client.cardRefund.groupBy({
        by: ['paymentId'],
        _sum: { amountKobo: true },
        where: { paymentId: { in: paymentIds }, status: { not: 'moved_to_payout' } },
      }),
      this.db.client.payout.groupBy({
        by: ['paymentId'],
        _sum: { amountKobo: true },
        where: { paymentId: { in: paymentIds }, purpose: 'refund' },
      }),
    ]);
    const totals = new Map<string, Kobo>();
    for (const row of [...cards, ...payouts]) {
      if (!row.paymentId) continue;
      totals.set(row.paymentId, (totals.get(row.paymentId) ?? 0) + fromBigInt(row._sum.amountKobo ?? 0n));
    }
    return totals;
  }
}

export class PrismaPayoutRepository implements PayoutRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async create(payout: NewPayout, at: Date): Promise<Payout> {
    const id = newId();
    const row = await this.db.client.payout.create({
      data: {
        id,
        recipientId: payout.recipientId,
        purpose: payout.purpose,
        jobId: payout.jobId,
        paymentId: payout.paymentId,
        amountKobo: BigInt(payout.amountKobo),
        status: payout.bank ? 'pending' : 'awaiting_bank_account',
        createdAt: at,
        ...this.bankColumns(id, payout.bank),
      },
    });
    return this.toPayout(row);
  }

  async find(payoutId: string): Promise<Payout | null> {
    const row = await this.db.client.payout.findUnique({ where: { id: payoutId } });
    return row ? this.toPayout(row) : null;
  }

  async findByReference(reference: string): Promise<Payout | null> {
    const row = await this.db.client.payout.findUnique({ where: { reference } });
    return row ? this.toPayout(row) : null;
  }

  async lock(payoutId: string): Promise<Payout | null> {
    await this.db.client.$queryRaw`SELECT id FROM payments.payouts WHERE id = ${payoutId}::uuid FOR UPDATE`;
    return this.find(payoutId);
  }

  async update(payoutId: string, changes: Partial<Omit<Payout, 'id' | 'recipientId' | 'purpose'>>) {
    const { bank, amountKobo, ...rest } = changes;
    const row = await this.db.client.payout.update({
      where: { id: payoutId },
      data: {
        ...rest,
        ...(amountKobo !== undefined ? { amountKobo: BigInt(amountKobo) } : {}),
        ...(bank !== undefined ? this.bankColumns(payoutId, bank) : {}),
      },
    });
    return this.toPayout(row);
  }

  async due(now: Date, limit: number): Promise<string[]> {
    const rows = await this.db.client.payout.findMany({
      where: { status: 'pending', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async stale(sentBefore: Date, limit: number): Promise<string[]> {
    const rows = await this.db.client.payout.findMany({
      where: { status: 'processing', sentAt: { lte: sentBefore } },
      orderBy: { sentAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async attachBank(recipientId: string, bank: BankSnapshot, now: Date): Promise<string[]> {
    const rows = await this.db.client.payout.findMany({
      where: { recipientId, status: 'awaiting_bank_account' },
      select: { id: true },
    });
    for (const { id } of rows) {
      await this.db.client.payout.update({
        where: { id },
        data: { status: 'pending', nextAttemptAt: now, ...this.bankColumns(id, bank) },
      });
    }
    return rows.map((row) => row.id);
  }

  async listForRecipient(recipientId: string, limit: number): Promise<Payout[]> {
    const rows = await this.db.client.payout.findMany({
      where: { recipientId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => this.toPayout(row));
  }

  async listByStatus(status: PayoutStatus, limit: number): Promise<Payout[]> {
    const rows = await this.db.client.payout.findMany({
      where: { status },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return rows.map((row) => this.toPayout(row));
  }

  async recent(filter: { status?: PayoutStatus; limit: number }): Promise<Payout[]> {
    const rows = await this.db.client.payout.findMany({
      where: { status: filter.status },
      orderBy: { createdAt: 'desc' },
      take: filter.limit,
    });
    return rows.map((row) => this.toPayout(row));
  }

  async inFlight(recipientId: string): Promise<Kobo> {
    const { _sum } = await this.db.client.payout.aggregate({
      _sum: { amountKobo: true },
      where: { recipientId, purpose: 'earnings', status: { in: ['pending', 'processing'] } },
    });
    return fromBigInt(_sum.amountKobo ?? 0n);
  }

  private bankColumns(payoutId: string, bank: BankSnapshot | null) {
    return {
      bankCode: bank?.bankCode ?? null,
      bankName: bank?.bankName ?? null,
      lastFour: bank?.lastFour ?? null,
      accountNumberCipher: this.cipher.encryptNullable(
        bank?.accountNumber,
        fieldContext(PAYOUT_NUMBER, payoutId),
      ),
      accountNameCipher: this.cipher.encryptNullable(bank?.accountName, fieldContext(PAYOUT_NAME, payoutId)),
    };
  }

  private toPayout(row: PayoutRow): Payout {
    const accountNumber = this.cipher.decryptNullable(
      row.accountNumberCipher,
      fieldContext(PAYOUT_NUMBER, row.id),
    );
    const accountName = this.cipher.decryptNullable(row.accountNameCipher, fieldContext(PAYOUT_NAME, row.id));
    return {
      id: row.id,
      recipientId: row.recipientId,
      purpose: row.purpose,
      jobId: row.jobId,
      paymentId: row.paymentId,
      amountKobo: fromBigInt(row.amountKobo),
      status: row.status,
      reference: row.reference,
      attempts: row.attempts,
      bank:
        row.bankCode && row.bankName && row.lastFour && accountNumber && accountName
          ? {
              bankCode: row.bankCode,
              bankName: row.bankName,
              lastFour: row.lastFour,
              accountNumber,
              accountName,
            }
          : null,
      lastError: row.lastError,
      nextAttemptAt: row.nextAttemptAt,
      sentAt: row.sentAt,
      completedAt: row.completedAt,
      createdAt: row.createdAt,
    };
  }
}

const toCardRefund = (row: CardRefundRow): CardRefund => ({ ...row, amountKobo: fromBigInt(row.amountKobo) });

export class PrismaCardRefundRepository implements CardRefundRepository {
  constructor(private readonly db: Database) {}

  async create(refund: Omit<CardRefund, 'id' | 'status' | 'lastError' | 'createdAt'>, at: Date) {
    const row = await this.db.client.cardRefund.create({
      data: { ...refund, id: newId(), amountKobo: BigInt(refund.amountKobo), createdAt: at },
    });
    return toCardRefund(row);
  }

  async lock(refundId: string): Promise<CardRefund | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM payments.card_refunds WHERE id = ${refundId}::uuid FOR UPDATE`;
    const row = await this.db.client.cardRefund.findUnique({ where: { id: refundId } });
    return row ? toCardRefund(row) : null;
  }

  async update(refundId: string, changes: Partial<Pick<CardRefund, 'status' | 'lastError'>>) {
    return toCardRefund(await this.db.client.cardRefund.update({ where: { id: refundId }, data: changes }));
  }

  async pending(limit: number): Promise<string[]> {
    const rows = await this.db.client.cardRefund.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}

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
