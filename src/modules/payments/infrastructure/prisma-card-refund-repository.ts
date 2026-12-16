import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId } from '../../../shared/kernel/index.js';
import type { CardRefund as CardRefundRow } from '../../../generated/prisma/client.js';
import type { CardRefund } from '../domain/payment.js';
import type { CardRefundRepository } from '../domain/repositories.js';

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
