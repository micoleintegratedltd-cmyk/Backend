import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Party } from '../domain/job.js';
import type { VisitRepository } from '../domain/repositories.js';
import type { VisitProposal, VisitStatus } from '../domain/work.js';

export class PrismaVisitRepository implements VisitRepository {
  constructor(private readonly db: Database) {}

  async propose(visit: Omit<VisitProposal, 'id' | 'status' | 'respondedAt'>): Promise<VisitProposal> {
    await this.db.client.visitProposal.updateMany({
      where: { jobId: visit.jobId, status: 'pending' },
      data: { status: 'superseded', respondedAt: visit.createdAt },
    });
    return this.db.client.visitProposal.create({ data: { ...visit, id: newId() } });
  }

  async lock(visitId: string): Promise<VisitProposal | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM jobs.visit_proposals WHERE id = ${visitId}::uuid FOR UPDATE`;
    return this.db.client.visitProposal.findUnique({ where: { id: visitId } });
  }

  list(jobId: string): Promise<VisitProposal[]> {
    return this.db.client.visitProposal.findMany({ where: { jobId }, orderBy: { createdAt: 'asc' } });
  }

  async pendingProposers(jobIds: string[]): Promise<Map<string, Party>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.client.visitProposal.findMany({
      where: { jobId: { in: jobIds }, status: 'pending' },
      select: { jobId: true, proposedBy: true },
    });
    return new Map(rows.map((row) => [row.jobId, row.proposedBy]));
  }

  respond(visitId: string, status: VisitStatus, at: Date): Promise<VisitProposal> {
    return this.db.client.visitProposal.update({ where: { id: visitId }, data: { status, respondedAt: at } });
  }
}
