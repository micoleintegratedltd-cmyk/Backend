import type { SupportTicket as TicketRow } from '../../../generated/prisma/client.js';
import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import { isUniqueViolation, type Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { TicketFilter, TicketRepository } from '../domain/repositories.js';
import type { SupportTicket } from '../domain/ticket.js';

const ESCALATION = 'messaging.support_tickets.escalation';

// Saves support tickets. The reason a ticket was escalated is encrypted and tied to its row.
export class PrismaTicketRepository implements TicketRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async openFor(userId: string): Promise<SupportTicket | null> {
    const row = await this.db.client.supportTicket.findFirst({
      where: { userId, status: { not: 'closed' } },
    });
    return row ? this.toTicket(row) : null;
  }

  async lastClosedFor(userId: string, openedBefore?: Date): Promise<SupportTicket | null> {
    const row = await this.db.client.supportTicket.findFirst({
      where: { userId, status: 'closed', ...(openedBefore ? { createdAt: { lt: openedBefore } } : {}) },
      orderBy: { closedAt: 'desc' },
    });
    return row ? this.toTicket(row) : null;
  }

  async find(id: string): Promise<SupportTicket | null> {
    const row = await this.db.client.supportTicket.findUnique({ where: { id } });
    return row ? this.toTicket(row) : null;
  }

  async create(
    ticket: Pick<SupportTicket, 'conversationId' | 'userId' | 'subject' | 'jobId' | 'orderId'> & {
      awaitingSince: Date | null;
      replyBy: Date | null;
      at: Date;
    },
  ): Promise<SupportTicket | null> {
    const { at, ...fields } = ticket;
    try {
      const row = await this.db.client.supportTicket.create({
        data: { ...fields, id: newId(), createdAt: at, updatedAt: at },
      });
      return this.toTicket(row);
    } catch (error) {
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }

  async update(
    id: string,
    patch: Partial<Omit<SupportTicket, 'id' | 'number' | 'conversationId' | 'userId' | 'createdAt'>>,
  ): Promise<SupportTicket> {
    const { escalationReason, ...plain } = patch;
    const row = await this.db.client.supportTicket.update({
      where: { id },
      data: {
        ...plain,
        ...(escalationReason !== undefined
          ? { escalationCipher: this.cipher.encryptNullable(escalationReason, fieldContext(ESCALATION, id)) }
          : {}),
      },
    });
    return this.toTicket(row);
  }

  async list(filter: TicketFilter): Promise<SupportTicket[]> {
    const active = !filter.statuses.includes('closed');
    const rows = await this.db.client.supportTicket.findMany({
      where: {
        status: { in: filter.statuses },
        ...(filter.ownerId !== undefined ? { ownerId: filter.ownerId } : {}),
        ...(filter.priority ? { priority: filter.priority } : {}),
      },
      orderBy: active
        ? [{ replyBy: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }]
        : [{ closedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map((row) => this.toTicket(row));
  }

  async counts(adminId: string) {
    const rows = await this.db.client.supportTicket.groupBy({
      by: ['status', 'ownerId'],
      where: { status: { not: 'closed' } },
      _count: { _all: true },
    });
    const counts = { open: 0, waiting: 0, mine: 0, unassigned: 0 };
    for (const row of rows) {
      const count = row._count._all;
      if (row.status === 'open') counts.open += count;
      if (row.status === 'waiting') counts.waiting += count;
      if (row.ownerId === adminId) counts.mine += count;
      if (row.ownerId === null) counts.unassigned += count;
    }
    return counts;
  }

  private toTicket(row: TicketRow): SupportTicket {
    const { escalationCipher, ...rest } = row;
    return {
      ...rest,
      escalationReason: this.cipher.decryptNullable(escalationCipher, fieldContext(ESCALATION, row.id)),
    };
  }
}
