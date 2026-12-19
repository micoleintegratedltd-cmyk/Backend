import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { StaffReport } from '../domain/assignments.js';
import type { ReportRepository } from '../domain/repositories.js';

export class PrismaReportRepository implements ReportRepository {
  constructor(private readonly db: Database) {}

  create(report: Omit<StaffReport, 'id'>): Promise<StaffReport> {
    return this.db.client.staffReport.create({ data: { ...report, id: newId() } });
  }

  listForJob(jobId: string): Promise<StaffReport[]> {
    return this.db.client.staffReport.findMany({
      where: { jobId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
