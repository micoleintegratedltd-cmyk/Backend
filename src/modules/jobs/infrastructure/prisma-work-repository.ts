import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { WorkRepository } from '../domain/repositories.js';
import type { FilePurpose, JobFile, JobTask, JobUpdate } from '../domain/work.js';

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
