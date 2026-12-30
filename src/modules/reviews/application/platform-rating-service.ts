import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { JobsApi } from '../../jobs/index.js';
import { alreadyRatedAskMico, jobNotCompleted } from '../domain/errors.js';
import type {
  PlatformRating,
  PrismaPlatformRatingRepository,
} from '../infrastructure/prisma-platform-rating-repository.js';

// Customers and providers rating AskMico itself after a completed job, once each per job.
export class PlatformRatingService {
  constructor(
    private readonly ratings: PrismaPlatformRatingRepository,
    private readonly jobs: JobsApi,
    private readonly clock: Clock,
  ) {}

  async rate(authorId: string, input: { jobId: string; stars: number; comment: string | null }) {
    const job = await this.jobs.get(input.jobId);
    const party =
      job?.customerId === authorId ? 'customer' : job?.providerId === authorId ? 'provider' : null;
    if (!job || !party) throw new NotFoundError('Job');
    if (job.status !== 'completed') throw jobNotCompleted();
    if (await this.ratings.find(job.id, authorId)) throw alreadyRatedAskMico();
    return this.ratings.create({
      jobId: job.id,
      authorId,
      party,
      stars: input.stars,
      comment: input.comment,
      createdAt: this.clock.now(),
    });
  }

  mine(authorId: string, jobId: string): Promise<PlatformRating | null> {
    return this.ratings.find(jobId, authorId);
  }

  async forAdmin(limit: number, before: Date | undefined) {
    const [summary, ratings] = await Promise.all([
      this.ratings.summary(),
      this.ratings.latest(limit, before),
    ]);
    return { summary, ratings };
  }
}
