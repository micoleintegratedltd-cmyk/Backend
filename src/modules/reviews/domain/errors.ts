import { ConflictError } from '../../../shared/kernel/index.js';
import { REVIEW_WINDOW_DAYS } from './review.js';

export const jobNotCompleted = () =>
  new ConflictError('job_not_completed', 'You can leave a review once the job is completed.');

export const reviewWindowClosed = () =>
  new ConflictError(
    'review_window_closed',
    `Reviews can only be left within ${REVIEW_WINDOW_DAYS} days of the job.`,
  );

export const alreadyReviewed = () =>
  new ConflictError('already_reviewed', 'You have already reviewed this job.');
