import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newerThan, newId, type PageCursor } from '../../../shared/kernel/index.js';
import type { OrderIssue as IssueRow } from '../../../generated/prisma/client.js';
import type { IssueRepository, IssueStatus, OrderIssue } from '../domain/repositories.js';

const toIssue = (row: IssueRow): OrderIssue => ({ ...row, refundedKobo: fromBigInt(row.refundedKobo) });

export class PrismaIssueRepository implements IssueRepository {
  constructor(private readonly db: Database) {}

  async create(issue: Pick<OrderIssue, 'orderId' | 'reason' | 'note' | 'createdAt'>): Promise<OrderIssue> {
    return toIssue(await this.db.client.orderIssue.create({ data: { ...issue, id: newId() } }));
  }

  async find(orderId: string): Promise<OrderIssue | null> {
    const row = await this.db.client.orderIssue.findUnique({ where: { orderId } });
    return row ? toIssue(row) : null;
  }

  async list(statuses: IssueStatus[], limit: number, after?: PageCursor): Promise<OrderIssue[]> {
    const rows = await this.db.client.orderIssue.findMany({
      where: { status: { in: statuses }, ...newerThan(after) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toIssue);
  }

  async update(
    orderId: string,
    changes: Partial<Omit<OrderIssue, 'id' | 'orderId' | 'createdAt'>>,
  ): Promise<OrderIssue> {
    const { refundedKobo, ...rest } = changes;
    const row = await this.db.client.orderIssue.update({
      where: { orderId },
      data: { ...rest, ...(refundedKobo !== undefined ? { refundedKobo: BigInt(refundedKobo) } : {}) },
    });
    return toIssue(row);
  }
}
