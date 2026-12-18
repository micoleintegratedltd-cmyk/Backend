import type { Database } from '../../../shared/database/index.js';
import { FEE_PAYEES, type FeePayee, type FeeRate } from '../domain/fees.js';
import type { FeeRateRepository } from '../domain/repositories.js';

export class PrismaFeeRateRepository implements FeeRateRepository {
  constructor(private readonly db: Database) {}

  // Every payee, including ones whose rate was never set, which pay nothing.
  async list(): Promise<FeeRate[]> {
    const rows = await this.db.client.feeRate.findMany();
    const byPayee = new Map(rows.map((row) => [row.payee, row]));
    return FEE_PAYEES.map((payee) => {
      const row = byPayee.get(payee);
      return {
        payee,
        basisPoints: row?.basisPoints ?? 0,
        updatedBy: row?.updatedBy ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    });
  }

  async basisPoints(payee: FeePayee): Promise<number> {
    const row = await this.db.client.feeRate.findUnique({ where: { payee } });
    return row?.basisPoints ?? 0;
  }

  async set(payee: FeePayee, basisPoints: number, adminId: string): Promise<FeeRate> {
    const row = await this.db.client.feeRate.upsert({
      where: { payee },
      create: { payee, basisPoints, updatedBy: adminId },
      update: { basisPoints, updatedBy: adminId },
    });
    return { payee, basisPoints: row.basisPoints, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
  }
}
