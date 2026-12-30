import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, olderThan, type Kobo, type PageCursor } from '../../../shared/kernel/index.js';
import type { Payout as PayoutRow } from '../../../generated/prisma/client.js';
import type { BankSnapshot, Payout, PayoutStatus } from '../domain/payment.js';
import type { NewPayout, PayoutRepository } from '../domain/repositories.js';

const PAYOUT_NUMBER = 'payments.payouts.account_number';
const PAYOUT_NAME = 'payments.payouts.account_name';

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

  async recent(filter: { status?: PayoutStatus; before?: PageCursor; limit: number }): Promise<Payout[]> {
    const rows = await this.db.client.payout.findMany({
      where: { status: filter.status, ...olderThan(filter.before) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
