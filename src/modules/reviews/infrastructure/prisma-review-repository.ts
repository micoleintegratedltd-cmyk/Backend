import { isUniqueViolation, type Database } from '../../../shared/database/index.js';
import { alreadyReviewed } from '../domain/errors.js';
import { newId } from '../../../shared/kernel/index.js';
import type { Review as ReviewRow } from '../../../generated/prisma/client.js';
import type { ReviewRepository } from '../domain/repositories.js';
import type { RatingSummary, Review, ReviewDirection } from '../domain/review.js';

const toReview = (row: ReviewRow): Review => ({
  id: row.id,
  jobId: row.jobId,
  authorId: row.authorId,
  subjectId: row.subjectId,
  direction: row.direction,
  overall: row.overall,
  aspects:
    row.quality !== null && row.punctuality !== null && row.communication !== null && row.value !== null
      ? {
          quality: row.quality,
          punctuality: row.punctuality,
          communication: row.communication,
          value: row.value,
        }
      : null,
  tags: row.tags,
  text: row.text,
  photoKeys: row.photoKeys,
  voiceNoteKey: row.voiceNoteKey,
  voiceNoteSeconds: row.voiceNoteSeconds,
  hiddenAt: row.hiddenAt,
  createdAt: row.createdAt,
});

const round = (value: number | null) => Math.round((value ?? 0) * 10) / 10;

export class PrismaReviewRepository implements ReviewRepository {
  constructor(private readonly db: Database) {}

  async create(review: Omit<Review, 'id' | 'hiddenAt'>): Promise<Review> {
    const { aspects, ...rest } = review;
    try {
      const row = await this.db.client.review.create({ data: { ...rest, ...aspects, id: newId() } });
      return toReview(row);
    } catch (error) {
      // Two taps at once: the second one loses to the unique key on (job, author).
      if (isUniqueViolation(error)) throw alreadyReviewed();
      throw error;
    }
  }

  async find(jobId: string, authorId: string): Promise<Review | null> {
    const row = await this.db.client.review.findUnique({ where: { jobId_authorId: { jobId, authorId } } });
    return row ? toReview(row) : null;
  }

  async findById(id: string): Promise<Review | null> {
    const row = await this.db.client.review.findUnique({ where: { id } });
    return row ? toReview(row) : null;
  }

  async hide(id: string, at: Date): Promise<void> {
    await this.db.client.review.update({ where: { id }, data: { hiddenAt: at } });
  }

  async forJob(jobId: string): Promise<Review[]> {
    const rows = await this.db.client.review.findMany({ where: { jobId }, orderBy: { createdAt: 'asc' } });
    return rows.map(toReview);
  }

  async forSubject(
    subjectId: string,
    direction: ReviewDirection,
    limit: number,
    before?: Date,
  ): Promise<Review[]> {
    const rows = await this.db.client.review.findMany({
      where: { subjectId, direction, hiddenAt: null, createdAt: before ? { lt: before } : undefined },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toReview);
  }

  async summary(subjectId: string, direction: ReviewDirection): Promise<RatingSummary> {
    const client = this.db.client;
    const [stats, tags] = await Promise.all([
      client.review.aggregate({
        where: { subjectId, direction, hiddenAt: null },
        _avg: { overall: true, quality: true, punctuality: true, communication: true, value: true },
        _count: { _all: true },
      }),
      client.$queryRaw<{ tag: string; count: bigint }[]>`
        SELECT tag, count(*) AS count
        FROM reviews.reviews, unnest(tags) AS tag
        WHERE subject_id = ${subjectId}::uuid AND direction = ${direction}::reviews."ReviewDirection"
          AND hidden_at IS NULL
        GROUP BY tag ORDER BY count DESC, tag`,
    ]);
    const avg = stats._avg;
    return {
      rating: round(avg.overall),
      reviewCount: stats._count._all,
      aspects:
        direction === 'customer_to_provider' && stats._count._all > 0
          ? {
              quality: round(avg.quality),
              punctuality: round(avg.punctuality),
              communication: round(avg.communication),
              value: round(avg.value),
            }
          : null,
      tags: tags.map((row) => ({ tag: row.tag, count: Number(row.count) })),
    };
  }
}
