import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { AgencyChange, ChangeLog } from '../domain/repositories.js';

export class PrismaChangeLog implements ChangeLog {
  constructor(private readonly db: Database) {}

  async add(change: Omit<AgencyChange, 'id'>): Promise<void> {
    await this.db.client.agencyChange.create({
      data: { ...change, id: newId(), details: JSON.parse(JSON.stringify(change.details)) as object },
    });
  }

  async list(agencyId: string, filter: { staffId?: string; limit: number }): Promise<AgencyChange[]> {
    const rows = await this.db.client.agencyChange.findMany({
      where: { agencyId, staffId: filter.staffId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map((row) => ({ ...row, details: (row.details ?? {}) as Record<string, unknown> }));
  }
}
