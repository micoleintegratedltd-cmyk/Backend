import type { RatingSummary, Review, ReviewDirection } from './review.js';

export interface ReviewRepository {
  create(review: Omit<Review, 'id' | 'hiddenAt'>): Promise<Review>;
  find(jobId: string, authorId: string): Promise<Review | null>;
  findById(id: string): Promise<Review | null>;
  hide(id: string, at: Date): Promise<void>;
  forJob(jobId: string): Promise<Review[]>;
  // Public reviews, so hidden ones are left out here and in the summary.
  forSubject(subjectId: string, direction: ReviewDirection, limit: number, before?: Date): Promise<Review[]>;
  summary(subjectId: string, direction: ReviewDirection): Promise<RatingSummary>;
}
