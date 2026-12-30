import type { Database } from '../../../shared/database/index.js';
import { newId } from '../../../shared/kernel/index.js';

export interface PlatformRating {
  id: string;
  jobId: string;
  authorId: string;
  party: 'customer' | 'provider';
  stars: number;
  comment: string | null;
  createdAt: Date;
}

// How people rated AskMico itself after their jobs.
export class PrismaPlatformRatingRepository {
  constructor(private readonly db: Database) {}

  async find(jobId: string, authorId: string): Promise<PlatformRating | null> {
    const row = await this.db.client.platformRating.findUnique({
      where: { jobId_authorId: { jobId, authorId } },
    });
    return row ? { ...row, party: row.party as PlatformRating['party'] } : null;
  }

  async create(rating: Omit<PlatformRating, 'id'>): Promise<PlatformRating> {
    const row = await this.db.client.platformRating.create({ data: { id: newId(), ...rating } });
    return { ...row, party: row.party as PlatformRating['party'] };
  }

  async summary(): Promise<{ average: number; count: number }> {
    const result = await this.db.client.platformRating.aggregate({
      _avg: { stars: true },
      _count: { _all: true },
    });
    return { average: Math.round((result._avg.stars ?? 0) * 10) / 10, count: result._count._all };
  }

  async latest(limit: number, before: Date | undefined): Promise<PlatformRating[]> {
    const rows = await this.db.client.platformRating.findMany({
      where: before ? { createdAt: { lt: before } } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({ ...row, party: row.party as PlatformRating['party'] }));
  }
}
