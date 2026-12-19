import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { WorkSubmission } from '../domain/assignments.js';
import type { SubmissionRepository } from '../domain/repositories.js';

export class PrismaSubmissionRepository implements SubmissionRepository {
  constructor(private readonly db: Database) {}

  create(
    submission: Pick<WorkSubmission, 'agencyId' | 'jobId' | 'staffId' | 'note' | 'photoKeys' | 'createdAt'>,
  ): Promise<WorkSubmission> {
    return this.db.client.workSubmission.create({ data: { ...submission, id: newId() } });
  }

  pendingFor(jobId: string): Promise<WorkSubmission | null> {
    return this.db.client.workSubmission.findFirst({ where: { jobId, status: 'pending' } });
  }

  async lock(submissionId: string): Promise<WorkSubmission | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM agencies.work_submissions WHERE id = ${submissionId}::uuid FOR UPDATE`;
    return this.db.client.workSubmission.findUnique({ where: { id: submissionId } });
  }

  listForJob(jobId: string): Promise<WorkSubmission[]> {
    return this.db.client.workSubmission.findMany({
      where: { jobId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  review(
    submissionId: string,
    review: Pick<WorkSubmission, 'status' | 'reviewNote' | 'reviewedBy' | 'reviewedAt'>,
  ): Promise<WorkSubmission> {
    return this.db.client.workSubmission.update({ where: { id: submissionId }, data: review });
  }
}
