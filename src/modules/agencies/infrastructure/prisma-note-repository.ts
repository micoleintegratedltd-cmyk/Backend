import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';
import type { AgencyNote, NoteRepository } from '../domain/repositories.js';

export class PrismaNoteRepository implements NoteRepository {
  constructor(private readonly db: Database) {}

  create(note: Omit<AgencyNote, 'id'>): Promise<AgencyNote> {
    return this.db.client.agencyNote.create({ data: { ...note, id: newId() } });
  }

  list(agencyId: string, limit: number): Promise<AgencyNote[]> {
    return this.db.client.agencyNote.findMany({
      where: { agencyId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }
}
