import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import { LIVE, type Assignment, type AssignmentStatus } from '../domain/assignments.js';
import type { AssignmentRepository } from '../domain/repositories.js';

export class PrismaAssignmentRepository implements AssignmentRepository {
  constructor(private readonly db: Database) {}

  create(
    assignment: Omit<Assignment, 'id' | 'status' | 'declineReason' | 'respondedAt'>,
  ): Promise<Assignment> {
    return this.db.client.assignment.create({ data: { ...assignment, id: newId() } });
  }

  find(agencyId: string, assignmentId: string): Promise<Assignment | null> {
    return this.db.client.assignment.findFirst({ where: { id: assignmentId, agencyId } });
  }

  async lock(assignmentId: string): Promise<Assignment | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM agencies.assignments WHERE id = ${assignmentId}::uuid FOR UPDATE`;
    return this.db.client.assignment.findUnique({ where: { id: assignmentId } });
  }

  liveFor(jobId: string, staffId: string): Promise<Assignment | null> {
    return this.db.client.assignment.findFirst({ where: { jobId, staffId, status: { in: LIVE } } });
  }

  listForJob(jobId: string): Promise<Assignment[]> {
    return this.db.client.assignment.findMany({
      where: { jobId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  listForStaff(staffId: string, statuses: AssignmentStatus[], limit: number): Promise<Assignment[]> {
    return this.db.client.assignment.findMany({
      where: { staffId, status: { in: statuses } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }

  async liveCounts(agencyId: string): Promise<Map<string, number>> {
    const rows = await this.db.client.assignment.groupBy({
      by: ['staffId'],
      _count: { _all: true },
      where: { agencyId, status: { in: LIVE } },
    });
    return new Map(rows.map((row) => [row.staffId, row._count._all]));
  }

  overdue(now: Date, limit: number): Promise<Assignment[]> {
    return this.db.client.assignment.findMany({
      where: { status: 'notified', respondBy: { lt: now } },
      orderBy: { respondBy: 'asc' },
      take: limit,
    });
  }

  update(
    assignmentId: string,
    changes: Partial<Pick<Assignment, 'status' | 'lead' | 'declineReason' | 'respondedAt'>>,
  ): Promise<Assignment> {
    return this.db.client.assignment.update({ where: { id: assignmentId }, data: changes });
  }
}
