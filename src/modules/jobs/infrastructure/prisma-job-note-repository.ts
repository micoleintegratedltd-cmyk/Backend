import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { JobAdminNote, JobNoteRepository } from '../domain/repositories.js';

const BODY = 'jobs.job_admin_notes.body';

export class PrismaJobNoteRepository implements JobNoteRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async add(note: JobAdminNote): Promise<void> {
    await this.db.client.jobAdminNote.create({
      data: {
        id: note.id,
        jobId: note.jobId,
        authorId: note.authorId,
        bodyCipher: this.cipher.encrypt(note.body, fieldContext(BODY, note.id)),
        createdAt: note.createdAt,
      },
    });
  }

  async list(jobId: string, limit: number): Promise<JobAdminNote[]> {
    const rows = await this.db.client.jobAdminNote.findMany({
      where: { jobId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      jobId: row.jobId,
      authorId: row.authorId,
      body: this.cipher.decrypt(row.bodyCipher, fieldContext(BODY, row.id)),
      createdAt: row.createdAt,
    }));
  }
}
