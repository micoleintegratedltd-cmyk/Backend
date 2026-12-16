import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Job as JobRow } from '../../../generated/prisma/client.js';
import type { Job, JobStatus } from '../domain/job.js';
import type { JobChanges, JobRepository, NewJob } from '../domain/repositories.js';
import type { JobActivity } from '../domain/work.js';
import { big, json, kobo } from './prisma-values.js';

const toJob = (row: JobRow): Job => ({
  ...row,
  agreedTotalKobo: kobo(row.agreedTotalKobo),
  pendingTotalKobo: kobo(row.pendingTotalKobo),
  transportKobo: kobo(row.transportKobo),
});

export class PrismaJobRepository implements JobRepository {
  constructor(private readonly db: Database) {}

  async create(job: NewJob, at: Date): Promise<Job> {
    const row = await this.db.client.job.create({
      data: { ...job, id: newId(), createdAt: at, updatedAt: at },
    });
    return toJob(row);
  }

  async find(jobId: string): Promise<Job | null> {
    const row = await this.db.client.job.findUnique({ where: { id: jobId } });
    return row ? toJob(row) : null;
  }

  async lock(jobId: string): Promise<Job | null> {
    await this.db.client.$queryRaw`SELECT id FROM jobs.jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
    return this.find(jobId);
  }

  async update(jobId: string, changes: JobChanges, at: Date): Promise<Job> {
    const { agreedTotalKobo, pendingTotalKobo, transportKobo, ...rest } = changes;
    const row = await this.db.client.job.update({
      where: { id: jobId },
      data: {
        ...rest,
        agreedTotalKobo: big(agreedTotalKobo),
        pendingTotalKobo: big(pendingTotalKobo),
        transportKobo: big(transportKobo),
        updatedAt: at,
      },
    });
    return toJob(row);
  }

  async list(filter: {
    customerId?: string;
    providerId?: string;
    projectId?: string;
    statuses: JobStatus[];
  }): Promise<Job[]> {
    const rows = await this.db.client.job.findMany({
      where: {
        customerId: filter.customerId,
        providerId: filter.providerId,
        projectId: filter.projectId,
        status: { in: filter.statuses },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return rows.map(toJob);
  }

  async search(filter: { statuses?: JobStatus[]; idSuffix?: string; limit: number }): Promise<Job[]> {
    // Prisma can't run LIKE on a uuid column, so the reference is matched in SQL first.
    const ids = filter.idSuffix
      ? (
          await this.db.client.$queryRaw<{ id: string }[]>`
            SELECT id FROM jobs.jobs WHERE id::text LIKE ${'%' + filter.idSuffix} LIMIT ${filter.limit}`
        ).map((row) => row.id)
      : undefined;
    const rows = await this.db.client.job.findMany({
      where: {
        id: ids ? { in: ids } : undefined,
        status: filter.statuses ? { in: filter.statuses } : undefined,
      },
      orderBy: { updatedAt: 'desc' },
      take: filter.limit,
    });
    return rows.map(toJob);
  }

  async dueForRelease(now: Date, limit: number): Promise<string[]> {
    const rows = await this.db.client.job.findMany({
      where: { status: 'awaiting_confirmation', confirmBy: { lte: now } },
      orderBy: { confirmBy: 'asc' },
      select: { id: true },
      take: limit,
    });
    return rows.map((row) => row.id);
  }

  async addActivity(activity: Omit<JobActivity, 'id'>): Promise<void> {
    await this.db.client.jobActivity.create({
      data: { ...activity, id: newId(), data: json(activity.data) },
    });
  }

  async activities(jobId: string): Promise<JobActivity[]> {
    const rows = await this.db.client.jobActivity.findMany({
      where: { jobId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({ ...row, data: row.data as Record<string, unknown> }));
  }
}
