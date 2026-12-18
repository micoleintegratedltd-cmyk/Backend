import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId } from '../../../shared/kernel/index.js';
import type { EarlyPayout as EarlyPayoutRow } from '../../../generated/prisma/client.js';
import type { EarlyPayout } from '../domain/early-payout.js';
import type { EarlyPayoutRepository } from '../domain/repositories.js';

const toEarlyPayout = (row: EarlyPayoutRow): EarlyPayout => ({
  ...row,
  amountKobo: fromBigInt(row.amountKobo),
});

export class PrismaEarlyPayoutRepository implements EarlyPayoutRepository {
  constructor(private readonly db: Database) {}

  async create(
    payout: Pick<EarlyPayout, 'jobId' | 'providerId' | 'amountKobo' | 'reason' | 'createdAt'>,
  ): Promise<EarlyPayout> {
    const row = await this.db.client.earlyPayout.create({
      data: { ...payout, id: newId(), amountKobo: BigInt(payout.amountKobo) },
    });
    return toEarlyPayout(row);
  }

  async list(jobId: string): Promise<EarlyPayout[]> {
    const rows = await this.db.client.earlyPayout.findMany({
      where: { jobId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toEarlyPayout);
  }

  async lockOpen(jobId: string): Promise<EarlyPayout | null> {
    const [open] = await this.db.client.$queryRaw<{ id: string }[]>`
      SELECT id FROM jobs.early_payouts WHERE job_id = ${jobId}::uuid AND status = 'requested' FOR UPDATE`;
    if (!open) return null;
    const row = await this.db.client.earlyPayout.findUnique({ where: { id: open.id } });
    return row ? toEarlyPayout(row) : null;
  }

  async update(
    id: string,
    changes: Partial<Pick<EarlyPayout, 'status' | 'declineNote' | 'respondedAt'>>,
  ): Promise<EarlyPayout> {
    const row = await this.db.client.earlyPayout.update({ where: { id }, data: changes });
    return toEarlyPayout(row);
  }
}
