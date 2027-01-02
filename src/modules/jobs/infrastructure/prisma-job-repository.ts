import type { Database } from '../../../shared/database/index.js';
import { newId, updatedBefore, type PageCursor } from '../../../shared/kernel/index.js';
import type { Job as JobRow } from '../../../generated/prisma/client.js';
import { ACTIVE_STATUSES, type Job, type JobStatus, type TeamMember } from '../domain/job.js';
import type { JobChanges, JobRepository, NewJob, ProviderJobStats } from '../domain/repositories.js';
import type { JobActivity } from '../domain/work.js';
import { big, json, kobo } from './prisma-values.js';

const isMember = (value: unknown): value is TeamMember =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as TeamMember).firstName === 'string' &&
  typeof (value as TeamMember).lead === 'boolean';

const teamOf = (value: unknown): TeamMember[] => {
  const items: unknown[] = Array.isArray(value) ? value : [];
  return items.filter(isMember);
};

const toJob = (row: JobRow): Job => ({
  ...row,
  team: teamOf(row.team),
  agreedTotalKobo: kobo(row.agreedTotalKobo),
  pendingTotalKobo: kobo(row.pendingTotalKobo),
  transportKobo: kobo(row.transportKobo),
});

export class PrismaJobRepository implements JobRepository {
  constructor(private readonly db: Database) {}

  async providerStats(providerId: string, since: Date): Promise<ProviderJobStats> {
    const [row] = await this.db.client.$queryRaw<
      { quotes_sent: number; quotes_won: number; jobs_completed: number }[]
    >`
      SELECT
        count(q.id) FILTER (WHERE q.sent_at >= ${since})::int AS quotes_sent,
        count(q.id) FILTER (WHERE q.sent_at >= ${since} AND q.status = 'accepted')::int AS quotes_won,
        (SELECT count(*) FROM jobs.jobs d
          WHERE d.provider_id = ${providerId}::uuid AND d.completed_at >= ${since})::int AS jobs_completed
      FROM jobs.jobs j
      LEFT JOIN jobs.quotes q ON q.job_id = j.id AND q.kind = 'initial'
      WHERE j.provider_id = ${providerId}::uuid`;
    return {
      quotesSent: row?.quotes_sent ?? 0,
      quotesWon: row?.quotes_won ?? 0,
      jobsCompleted: row?.jobs_completed ?? 0,
    };
  }

  async bookingCounts(userId: string): Promise<{ total: number; active: number }> {
    const mine = { OR: [{ customerId: userId }, { providerId: userId }] };
    // One after the other, since this can run inside other modules' transactions.
    const total = await this.db.client.job.count({ where: mine });
    const active = await this.db.client.job.count({ where: { ...mine, status: { in: ACTIVE_STATUSES } } });
    return { total, active };
  }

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

  async forProvider(
    providerId: string,
    filter: { statuses: JobStatus[]; completedFrom?: Date; completedTo?: Date; limit: number },
  ): Promise<Job[]> {
    const completedAt =
      filter.completedFrom || filter.completedTo
        ? { gte: filter.completedFrom, lte: filter.completedTo }
        : undefined;
    const rows = await this.db.client.job.findMany({
      where: { providerId, status: { in: filter.statuses }, completedAt },
      orderBy: [{ completedAt: 'desc' }, { updatedAt: 'desc' }],
      take: filter.limit,
    });
    return rows.map(toJob);
  }

  async bookedVisits(providerId: string, from: Date, to: Date) {
    const rows = await this.db.client.job.findMany({
      where: {
        providerId,
        status: 'visit_booked',
        visitStartsAt: { lt: to },
        visitEndsAt: { gt: from },
      },
      select: { visitStartsAt: true, visitEndsAt: true },
    });
    return rows.map((row) => ({ startsAt: row.visitStartsAt!, endsAt: row.visitEndsAt! }));
  }

  async findForProject(projectId: string, providerId: string): Promise<Job | null> {
    const row = await this.db.client.job.findFirst({ where: { projectId, providerId } });
    return row ? toJob(row) : null;
  }

  async lock(jobId: string): Promise<Job | null> {
    await this.db.client.$queryRaw`SELECT id FROM jobs.jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
    return this.find(jobId);
  }

  async setTeam(jobId: string, team: TeamMember[]): Promise<void> {
    await this.db.client.job.update({
      where: { id: jobId },
      data: { team: json(team.map((member) => ({ firstName: member.firstName, lead: member.lead }))) },
    });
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

  async search(filter: {
    statuses?: JobStatus[];
    idSuffix?: string;
    escalated?: boolean;
    before?: PageCursor;
    limit: number;
  }): Promise<Job[]> {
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
        escalatedAt: filter.escalated === undefined ? undefined : filter.escalated ? { not: null } : null,
        ...updatedBefore(filter.before),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(toJob);
  }

  async dueForRelease(now: Date, limit: number): Promise<string[]> {
    const rows = await this.db.client.job.findMany({
      where: { status: 'awaiting_confirmation', confirmBy: { lte: now }, pausedAt: null },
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
