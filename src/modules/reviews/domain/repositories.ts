import type { RatingSummary, Review, ReviewDirection } from './review.js';

export interface ReviewRepository {
  create(review: Omit<Review, 'id'>): Promise<Review>;
  find(jobId: string, authorId: string): Promise<Review | null>;
  forJob(jobId: string): Promise<Review[]>;
  forSubject(subjectId: string, direction: ReviewDirection, limit: number, before?: Date): Promise<Review[]>;
  summary(subjectId: string, direction: ReviewDirection): Promise<RatingSummary>;
}
