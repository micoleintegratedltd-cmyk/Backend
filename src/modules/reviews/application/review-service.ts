import type { EventBus } from '../../../shared/events/index.js';
import { NotFoundError, type Clock } from '../../../shared/kernel/index.js';
import type { PresignedUpload, UploadKind, Uploads } from '../../../shared/storage/index.js';
import type { JobsApi } from '../../jobs/index.js';
import { alreadyReviewed, jobNotCompleted, reviewWindowClosed } from '../domain/errors.js';
import type { ReviewRepository } from '../domain/repositories.js';
import { REVIEW_WINDOW_DAYS, type Aspects, type Review } from '../domain/review.js';

export const REVIEW_UPLOAD: UploadKind = {
  prefix: 'reviews',
  maxBytes: 20 * 1024 * 1024,
  contentTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'audio/mp4',
    'audio/mpeg',
    'audio/webm',
    'audio/ogg',
  ],
};

export interface ReviewInput {
  jobId: string;
  overall: number;
  aspects?: Aspects;
  tags: string[];
  text: string | null;
  photos: string[];
  voiceNote: { key: string; seconds: number } | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Reviews after a completed job. A customer's review moves the artisan's rating in search.
export class ReviewService {
  constructor(
    private readonly reviews: ReviewRepository,
    private readonly jobs: JobsApi,
    private readonly uploads: Uploads,
    private readonly events: EventBus,
    private readonly clock: Clock,
  ) {}

  beginUpload(userId: string, file: { contentType: string; size: number }): Promise<PresignedUpload> {
    return this.uploads.begin(REVIEW_UPLOAD, userId, file);
  }

  async post(authorId: string, input: ReviewInput): Promise<Review> {
    const job = await this.jobs.get(input.jobId);
    const byCustomer = job?.customerId === authorId;
    if (!job || (!byCustomer && job.providerId !== authorId)) throw new NotFoundError('Job');
    if (job.status !== 'completed' || !job.completedAt) throw jobNotCompleted();
    if (this.clock.now().getTime() - job.completedAt.getTime() > REVIEW_WINDOW_DAYS * DAY_MS)
      throw reviewWindowClosed();
    if (await this.reviews.find(job.id, authorId)) throw alreadyReviewed();

    const photos = await Promise.all(
      input.photos.map((key) => this.uploads.confirm(REVIEW_UPLOAD, authorId, key)),
    );
    const voice = input.voiceNote
      ? await this.uploads.confirm(REVIEW_UPLOAD, authorId, input.voiceNote.key)
      : null;
    const review = await this.reviews.create({
      jobId: job.id,
      authorId,
      subjectId: byCustomer ? job.providerId : job.customerId,
      direction: byCustomer ? 'customer_to_provider' : 'provider_to_customer',
      overall: input.overall,
      aspects: byCustomer ? (input.aspects ?? null) : null,
      tags: input.tags,
      text: input.text,
      photoKeys: photos.map((photo) => photo.key),
      voiceNoteKey: voice?.key ?? null,
      voiceNoteSeconds: voice ? (input.voiceNote?.seconds ?? null) : null,
      createdAt: this.clock.now(),
    });

    await this.events.publish('reviews.posted', {
      reviewId: review.id,
      jobId: job.id,
      authorId,
      subjectId: review.subjectId,
      direction: review.direction,
      overall: review.overall,
    });
    if (byCustomer) {
      const { rating, reviewCount } = await this.reviews.summary(job.providerId, 'customer_to_provider');
      await this.events.publish('reviews.provider_rated', {
        providerId: job.providerId,
        rating,
        reviewCount,
      });
    }
    return review;
  }

  // Both reviews for a job, for the two people on it.
  async forJob(userId: string, jobId: string): Promise<Review[]> {
    const job = await this.jobs.get(jobId);
    if (!job || (job.customerId !== userId && job.providerId !== userId)) throw new NotFoundError('Job');
    return this.reviews.forJob(jobId);
  }

  forProvider(providerId: string, limit: number, before?: Date) {
    return Promise.all([
      this.reviews.summary(providerId, 'customer_to_provider'),
      this.reviews.forSubject(providerId, 'customer_to_provider', limit, before),
    ]);
  }
}
