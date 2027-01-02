import type { TrustCase as CaseRow } from '../../../generated/prisma/client.js';
import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import { isUniqueViolation, type Database } from '../../../shared/database/index.js';
import { newId, updatedBefore } from '../../../shared/kernel/index.js';
import { alreadyReported } from '../domain/errors.js';
import type { CaseFilter, NewTrustCase, TrustCaseRepository } from '../domain/repositories.js';
import type { FraudSignal, TargetType, TrustCase, TrustReport } from '../domain/trust-case.js';

const NOTE = 'trust.trust_reports.note';

const toCase = (row: CaseRow): TrustCase => ({
  id: row.id,
  number: row.number,
  kind: row.kind,
  targetType: row.targetType,
  targetId: row.targetId,
  ownerId: row.ownerId,
  signal: row.signal,
  signalKey: row.signalKey,
  accountIds: row.accountIds,
  status: row.status,
  outcome: row.outcome,
  escalatedAt: row.escalatedAt,
  closedAt: row.closedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export class PrismaTrustCaseRepository implements TrustCaseRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async openForTarget(
    input: NewTrustCase & { targetType: TargetType; targetId: string },
  ): Promise<TrustCase> {
    const existing = await this.findOpen(input.targetType, input.targetId);
    if (existing) return existing;
    try {
      return toCase(await this.db.client.trustCase.create({ data: { ...input, id: newId() } }));
    } catch (error) {
      // Someone else reported it at the same moment and their case won.
      if (!isUniqueViolation(error)) throw error;
      return (await this.findOpen(input.targetType, input.targetId))!;
    }
  }

  private async findOpen(targetType: TargetType, targetId: string): Promise<TrustCase | null> {
    const row = await this.db.client.trustCase.findFirst({
      where: { targetType, targetId, status: { not: 'closed' } },
    });
    return row ? toCase(row) : null;
  }

  async find(id: string): Promise<TrustCase | null> {
    const row = await this.db.client.trustCase.findUnique({ where: { id } });
    return row ? toCase(row) : null;
  }

  async lock(id: string): Promise<void> {
    await this.db.client.$queryRaw`SELECT id FROM trust.trust_cases WHERE id = ${id}::uuid FOR UPDATE`;
  }

  async update(
    id: string,
    patch: Partial<Omit<TrustCase, 'id' | 'number' | 'createdAt'>>,
  ): Promise<TrustCase> {
    return toCase(await this.db.client.trustCase.update({ where: { id }, data: patch }));
  }

  async list(filter: CaseFilter): Promise<TrustCase[]> {
    const rows = await this.db.client.trustCase.findMany({
      where: {
        status: { in: filter.statuses },
        ...(filter.fraudAlerts ? { kind: 'fraud_alert' } : {}),
        ...(filter.targetTypes ? { kind: 'report', targetType: { in: filter.targetTypes } } : {}),
        ...updatedBefore(filter.before),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(toCase);
  }

  async activeCounts() {
    const rows = await this.db.client.trustCase.groupBy({
      by: ['kind', 'targetType'],
      where: { status: { not: 'closed' } },
      _count: { _all: true },
    });
    return rows.map((row) => ({ kind: row.kind, targetType: row.targetType, count: row._count._all }));
  }

  async addReport(report: Omit<TrustReport, 'id'>): Promise<TrustReport> {
    const id = newId();
    try {
      await this.db.client.trustReport.create({
        data: {
          id,
          caseId: report.caseId,
          reporterId: report.reporterId,
          reason: report.reason,
          noteCipher: this.cipher.encryptNullable(report.note, fieldContext(NOTE, id)),
          createdAt: report.createdAt,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw alreadyReported();
      throw error;
    }
    return { ...report, id };
  }

  async reports(caseId: string): Promise<TrustReport[]> {
    const rows = await this.db.client.trustReport.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      caseId: row.caseId,
      reporterId: row.reporterId,
      reason: row.reason,
      note: this.cipher.decryptNullable(row.noteCipher, fieldContext(NOTE, row.id)),
      createdAt: row.createdAt,
    }));
  }

  async reportCounts(caseIds: string[], since: Date) {
    const counts = new Map<string, { total: number; recent: number }>();
    if (caseIds.length === 0) return counts;
    const rows = await this.db.client.$queryRaw<{ case_id: string; total: bigint; recent: bigint }[]>`
      SELECT case_id, count(*) AS total, count(*) FILTER (WHERE created_at >= ${since}) AS recent
      FROM trust.trust_reports
      WHERE case_id = ANY(${caseIds}::uuid[])
      GROUP BY case_id`;
    for (const row of rows) counts.set(row.case_id, { total: Number(row.total), recent: Number(row.recent) });
    return counts;
  }

  async openAlert(signal: FraudSignal, key: string): Promise<TrustCase | null> {
    const row = await this.db.client.trustCase.findFirst({
      where: { signal, signalKey: key, status: { not: 'closed' } },
    });
    return row ? toCase(row) : null;
  }

  async lastClosedAlert(signal: FraudSignal, key: string): Promise<TrustCase | null> {
    const row = await this.db.client.trustCase.findFirst({
      where: { signal, signalKey: key, status: 'closed' },
      orderBy: { closedAt: 'desc' },
    });
    return row ? toCase(row) : null;
  }

  async createAlert(input: {
    signal: FraudSignal;
    signalKey: string;
    accountIds: string[];
    at: Date;
  }): Promise<TrustCase | null> {
    const { at, ...alert } = input;
    try {
      return toCase(
        await this.db.client.trustCase.create({
          data: { ...alert, id: newId(), kind: 'fraud_alert', createdAt: at, updatedAt: at },
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }

  async reportedAccounts(since: Date, minReporters: number): Promise<string[]> {
    // Counting different reporters across every case about one account needs a join with GROUP BY and
    // HAVING, which Prisma can't express.
    const rows = await this.db.client.$queryRaw<{ owner_id: string }[]>`
      SELECT c.owner_id
      FROM trust.trust_reports r
      JOIN trust.trust_cases c ON c.id = r.case_id
      WHERE r.created_at >= ${since} AND c.owner_id IS NOT NULL
      GROUP BY c.owner_id
      HAVING count(DISTINCT r.reporter_id) >= ${minReporters}`;
    return rows.map((row) => row.owner_id);
  }

  async reportersAfter(accountId: string, after: Date): Promise<number> {
    const rows = await this.db.client.trustReport.findMany({
      where: { createdAt: { gt: after }, trustCase: { ownerId: accountId } },
      select: { reporterId: true },
      distinct: ['reporterId'],
    });
    return rows.length;
  }
}
