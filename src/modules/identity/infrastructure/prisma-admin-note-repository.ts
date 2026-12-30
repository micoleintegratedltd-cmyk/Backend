import { fieldContext, type FieldCipher } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { AdminNote, AdminNoteRepository } from '../domain/repositories.js';

const BODY = 'identity.admin_notes.body';

export class PrismaAdminNoteRepository implements AdminNoteRepository {
  constructor(
    private readonly db: Database,
    private readonly cipher: FieldCipher,
  ) {}

  async add(note: AdminNote): Promise<void> {
    await this.db.client.adminNote.create({
      data: {
        id: note.id,
        userId: note.userId,
        authorId: note.authorId,
        bodyCipher: this.cipher.encrypt(note.body, fieldContext(BODY, note.id)),
        createdAt: note.createdAt,
      },
    });
  }

  async list(userId: string, limit: number): Promise<AdminNote[]> {
    const rows = await this.db.client.adminNote.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      authorId: row.authorId,
      body: this.cipher.decrypt(row.bodyCipher, fieldContext(BODY, row.id)),
      createdAt: row.createdAt,
    }));
  }
}
