import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { ReviewRepository } from '../domain/repositories.js';

// What the trust and safety team sees of a reported review.
export interface ReportedReview {
  id: string;
  jobId: string;
  authorId: string;
  subjectId: string;
  overall: number;
  text: string | null;
  hidden: boolean;
  createdAt: Date;
}

// Lets AskMico hide a review after a report. A hidden review leaves the public list and the rating.
export class ReviewModeration {
  constructor(private readonly deps: { reviews: ReviewRepository; events: EventBus; clock: Clock }) {}

  async describe(reviewId: string): Promise<ReportedReview | null> {
    const review = await this.deps.reviews.findById(reviewId);
    if (!review) return null;
    const { id, jobId, authorId, subjectId, overall, text, createdAt } = review;
    return { id, jobId, authorId, subjectId, overall, text, hidden: review.hiddenAt !== null, createdAt };
  }

  async hide(reviewId: string): Promise<void> {
    const { reviews, events, clock } = this.deps;
    const review = await reviews.findById(reviewId);
    if (!review || review.hiddenAt) return;
    await reviews.hide(reviewId, clock.now());
    if (review.direction !== 'customer_to_provider') return;
    const { rating, reviewCount } = await reviews.summary(review.subjectId, 'customer_to_provider');
    await events.publish('reviews.provider_rated', { providerId: review.subjectId, rating, reviewCount });
  }
}
