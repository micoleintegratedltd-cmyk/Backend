import type { Database } from '../../../shared/database/index.js';
import { fromBigInt, newId, type Kobo } from '../../../shared/kernel/index.js';
import type {
  ChangeRequest as ChangeRow,
  Job as JobRow,
  Prisma,
  Quote as QuoteRow,
} from '../../../generated/prisma/client.js';
import type { Job, JobStatus, Party } from '../domain/job.js';
import type { ChargeLine, MaterialLine, Quote, QuoteRejectReason } from '../domain/quote.js';
import type {
  ChangeChanges,
  ChangeRepository,
  JobChanges,
  JobRepository,
  NewChange,
  NewJob,
  NewQuote,
  QuoteRepository,
  VisitRepository,
  WorkRepository,
} from '../domain/repositories.js';
import {
  OPEN_CHANGE_STATUSES,
  type ChangeDeclineReason,
  type ChangeRequest,
  type FilePurpose,
  type JobActivity,
  type JobFile,
  type JobTask,
  type JobUpdate,
  type VisitProposal,
  type VisitStatus,
} from '../domain/work.js';

const kobo = (value: bigint | null): Kobo | null => (value === null ? null : fromBigInt(value));
const big = (value: Kobo | null | undefined) =>
  value === undefined ? undefined : value === null ? null : BigInt(value);
const json = (value: unknown) => value as Prisma.InputJsonValue;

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

const toQuote = (row: QuoteRow): Quote => ({
  ...row,
  charges: row.charges as unknown as ChargeLine[],
  materials: row.materials as unknown as MaterialLine[],
  totalKobo: fromBigInt(row.totalKobo),
  transportKobo: fromBigInt(row.transportKobo),
  validUntil: row.validUntil.toISOString().slice(0, 10),
  rejectReason: row.rejectReason as QuoteRejectReason | null,
});

export class PrismaQuoteRepository implements QuoteRepository {
  constructor(private readonly db: Database) {}

  async create(quote: NewQuote): Promise<Quote> {
    const client = this.db.client;
    const last = await client.quote.findFirst({
      where: { jobId: quote.jobId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    await client.quote.updateMany({
      where: { jobId: quote.jobId, status: 'sent' },
      data: { status: 'superseded' },
    });
    const row = await client.quote.create({
      data: {
        ...quote,
        id: newId(),
        version: (last?.version ?? 0) + 1,
        charges: json(quote.charges),
        materials: json(quote.materials),
        totalKobo: BigInt(quote.totalKobo),
        transportKobo: BigInt(quote.transportKobo),
        validUntil: new Date(`${quote.validUntil}T00:00:00Z`),
      },
    });
    return toQuote(row);
  }

  async find(quoteId: string): Promise<Quote | null> {
    const row = await this.db.client.quote.findUnique({ where: { id: quoteId } });
    return row ? toQuote(row) : null;
  }

  async lock(quoteId: string): Promise<Quote | null> {
    await this.db.client.$queryRaw`SELECT id FROM jobs.quotes WHERE id = ${quoteId}::uuid FOR UPDATE`;
    return this.find(quoteId);
  }

  async list(jobId: string): Promise<Quote[]> {
    const rows = await this.db.client.quote.findMany({ where: { jobId }, orderBy: { version: 'asc' } });
    return rows.map(toQuote);
  }

  async latest(jobIds: string[]): Promise<Map<string, Quote>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.client.quote.findMany({
      where: { jobId: { in: jobIds } },
      orderBy: [{ jobId: 'asc' }, { version: 'desc' }],
      distinct: ['jobId'],
    });
    return new Map(rows.map((row) => [row.jobId, toQuote(row)]));
  }

  async update(quoteId: string, changes: Parameters<QuoteRepository['update']>[1]): Promise<Quote> {
    return toQuote(await this.db.client.quote.update({ where: { id: quoteId }, data: changes }));
  }
}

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

export class PrismaWorkRepository implements WorkRepository {
  constructor(private readonly db: Database) {}

  async replaceTasks(
    jobId: string,
    tasks: { title: string; estimateMinutes: number | null }[],
    at: Date,
  ): Promise<JobTask[]> {
    const client = this.db.client;
    await client.jobTask.deleteMany({ where: { jobId } });
    await client.jobTask.createMany({
      data: tasks.map((task, position) => ({ ...task, id: newId(), jobId, position, createdAt: at })),
    });
    return this.tasks(jobId);
  }

  tasks(jobId: string): Promise<JobTask[]> {
    return this.db.client.jobTask.findMany({ where: { jobId }, orderBy: { position: 'asc' } });
  }

  async taskCounts(jobIds: string[]): Promise<Map<string, { done: number; total: number }>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.client.jobTask.groupBy({
      by: ['jobId'],
      where: { jobId: { in: jobIds } },
      _count: { _all: true, doneAt: true },
    });
    return new Map(rows.map((row) => [row.jobId, { done: row._count.doneAt, total: row._count._all }]));
  }

  updateTask(taskId: string, changes: Pick<JobTask, 'doneAt' | 'note'>): Promise<JobTask> {
    return this.db.client.jobTask.update({ where: { id: taskId }, data: changes });
  }

  addUpdate(update: Omit<JobUpdate, 'id'>): Promise<JobUpdate> {
    return this.db.client.jobUpdate.create({ data: { ...update, id: newId() } });
  }

  updates(jobId: string): Promise<JobUpdate[]> {
    return this.db.client.jobUpdate.findMany({ where: { jobId }, orderBy: { createdAt: 'desc' } });
  }

  async addFiles(files: Omit<JobFile, 'id'>[]): Promise<void> {
    if (files.length === 0) return;
    await this.db.client.jobFile.createMany({ data: files.map((file) => ({ ...file, id: newId() })) });
  }

  files(jobId: string, purposes?: FilePurpose[]): Promise<JobFile[]> {
    return this.db.client.jobFile.findMany({
      where: { jobId, purpose: purposes ? { in: purposes } : undefined },
      orderBy: { createdAt: 'asc' },
    });
  }
}

const toChange = (row: ChangeRow): ChangeRequest => ({
  ...row,
  previousTotalKobo: fromBigInt(row.previousTotalKobo),
  newTotalKobo: kobo(row.newTotalKobo),
  heldKobo: kobo(row.heldKobo),
  charges: row.charges as unknown as ChargeLine[] | null,
  materials: row.materials as unknown as MaterialLine[] | null,
  declineReason: row.declineReason as ChangeDeclineReason | null,
  heldOutcome: row.heldOutcome as 'provider' | 'customer' | null,
});

const changeData = (changes: ChangeChanges) => {
  const { previousTotalKobo, newTotalKobo, heldKobo, charges, materials, ...rest } = changes;
  return {
    ...rest,
    previousTotalKobo: big(previousTotalKobo) ?? undefined,
    newTotalKobo: big(newTotalKobo),
    heldKobo: big(heldKobo),
    charges: charges === undefined ? undefined : charges === null ? undefined : json(charges),
    materials: materials === undefined ? undefined : materials === null ? undefined : json(materials),
  };
};

export class PrismaChangeRepository implements ChangeRepository {
  constructor(private readonly db: Database) {}

  async create(change: NewChange): Promise<ChangeRequest> {
    const row = await this.db.client.changeRequest.create({
      data: {
        ...changeData(change),
        id: newId(),
        jobId: change.jobId,
        initiatedBy: change.initiatedBy,
        description: change.description,
        status: change.status,
        previousTotalKobo: BigInt(change.previousTotalKobo),
        createdAt: change.createdAt,
      },
    });
    return toChange(row);
  }

  async lock(changeId: string): Promise<ChangeRequest | null> {
    await this.db.client
      .$queryRaw`SELECT id FROM jobs.change_requests WHERE id = ${changeId}::uuid FOR UPDATE`;
    const row = await this.db.client.changeRequest.findUnique({ where: { id: changeId } });
    return row ? toChange(row) : null;
  }

  async list(jobId: string): Promise<ChangeRequest[]> {
    const rows = await this.db.client.changeRequest.findMany({
      where: { jobId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toChange);
  }

  async open(jobId: string): Promise<ChangeRequest | null> {
    const row = await this.db.client.changeRequest.findFirst({
      where: {
        jobId,
        status: { in: OPEN_CHANGE_STATUSES },
      },
    });
    return row ? toChange(row) : null;
  }

  async openFor(jobIds: string[]): Promise<Map<string, ChangeRequest>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.client.changeRequest.findMany({
      where: { jobId: { in: jobIds }, status: { in: OPEN_CHANGE_STATUSES } },
    });
    return new Map(rows.map((row) => [row.jobId, toChange(row)]));
  }

  async update(changeId: string, changes: ChangeChanges): Promise<ChangeRequest> {
    const row = await this.db.client.changeRequest.update({
      where: { id: changeId },
      data: changeData(changes),
    });
    return toChange(row);
  }

  async forAdmin(limit: number): Promise<ChangeRequest[]> {
    const rows = await this.db.client.changeRequest.findMany({
      where: {
        OR: [{ status: 'awaiting_review' }, { heldKobo: { gt: 0 }, settledAt: null }],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return rows.map(toChange);
  }
}
