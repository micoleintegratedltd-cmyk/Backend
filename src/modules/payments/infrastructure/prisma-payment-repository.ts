import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, olderThan, type Kobo, type PageCursor } from '../../../shared/kernel/index.js';
import type { Payment as PaymentRow } from '../../../generated/prisma/client.js';
import type { Payment, PaymentPurpose, PaymentStatus } from '../domain/payment.js';
import type { NewPayment, PaymentRepository } from '../domain/repositories.js';

const toPayment = (row: PaymentRow): Payment => ({
  ...row,
  amountKobo: fromBigInt(row.amountKobo),
  receivedKobo: row.receivedKobo === null ? null : fromBigInt(row.receivedKobo),
});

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

  async update(
    paymentId: string,
    changes: Partial<Omit<Payment, 'id' | 'reference' | 'jobId' | 'invoiceId' | 'orderId'>>,
  ) {
    const { amountKobo, receivedKobo, ...rest } = changes;
    const row = await this.db.client.payment.update({
      where: { id: paymentId },
      data: {
        ...rest,
        ...(amountKobo !== undefined ? { amountKobo: BigInt(amountKobo) } : {}),
        ...(receivedKobo !== undefined
          ? { receivedKobo: receivedKobo === null ? null : BigInt(receivedKobo) }
          : {}),
      },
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

  async recent(filter: {
    status?: PaymentStatus;
    purpose?: PaymentPurpose;
    before?: PageCursor;
    limit: number;
  }) {
    const rows = await this.db.client.payment.findMany({
      where: { status: filter.status, purpose: filter.purpose, ...olderThan(filter.before) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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

  async cancelOpenForInvoice(invoiceId: string): Promise<number> {
    const { count } = await this.db.client.payment.updateMany({
      where: { invoiceId, status: 'pending' },
      data: { status: 'cancelled' },
    });
    return count;
  }

  async cancelOpenForOrder(orderId: string): Promise<number> {
    const { count } = await this.db.client.payment.updateMany({
      where: { orderId, status: 'pending' },
      data: { status: 'cancelled' },
    });
    return count;
  }

  async dueForCheck(filter: { createdAfter: Date; createdBefore: Date; checkedBefore: Date; limit: number }) {
    const rows = await this.db.client.payment.findMany({
      where: {
        status: { in: ['pending', 'cancelled'] },
        receivedKobo: null,
        createdAt: { gte: filter.createdAfter, lte: filter.createdBefore },
        OR: [{ checkedAt: null }, { checkedAt: { lt: filter.checkedBefore } }],
      },
      orderBy: [{ checkedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: filter.limit,
    });
    return rows.map(toPayment);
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
