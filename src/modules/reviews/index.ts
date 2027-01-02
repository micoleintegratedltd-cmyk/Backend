import type { RouteMount } from '../../container.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Database } from '../../shared/database/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import { ReviewModeration, type ReportedReview } from './application/moderation.js';
import { PlatformRatingService } from './application/platform-rating-service.js';
import { ReviewService } from './application/review-service.js';
import { adminReviewRoutes, reviewRoutes } from './http/routes.js';
import { PrismaPlatformRatingRepository } from './infrastructure/prisma-platform-rating-repository.js';
import { PrismaReviewRepository } from './infrastructure/prisma-review-repository.js';
import './domain/events.js';

export { REVIEW_UPLOAD } from './application/review-service.js';

export type { ReportedReview };

// What the rest of the app can ask of reviews.
export interface ReviewsApi {
  describeReview(reviewId: string): Promise<ReportedReview | null>;
  // Takes a review out of public lists and the rating.
  hideReview(reviewId: string): Promise<void>;
}

export interface ReviewsModule {
  api: ReviewsApi;
  routes: RouteMount[];
}

export function createReviewsModule(deps: {
  db: Database;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  guards: AuthGuards;
  identity: IdentityApi;
  jobs: JobsApi;
}): ReviewsModule {
  const reviews = new PrismaReviewRepository(deps.db);
  const service = new ReviewService(reviews, deps.jobs, deps.uploads, deps.events, deps.clock);
  const askmico = new PlatformRatingService(
    new PrismaPlatformRatingRepository(deps.db),
    deps.jobs,
    deps.clock,
  );
  const moderation = new ReviewModeration({ reviews, events: deps.events, clock: deps.clock });
  return {
    api: {
      describeReview: (reviewId) => moderation.describe(reviewId),
      hideReview: (reviewId) => moderation.hide(reviewId),
    },
    routes: [
      { path: '/reviews', router: reviewRoutes(service, askmico, deps) },
      { path: '/admin/reviews', router: adminReviewRoutes(askmico, deps.guards) },
    ],
  };
}
