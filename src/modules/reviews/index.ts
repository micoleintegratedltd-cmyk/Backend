import type { RouteMount } from '../../container.js';
import type { EventBus } from '../../shared/events/index.js';
import type { Database } from '../../shared/database/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type { Uploads } from '../../shared/storage/index.js';
import type { AuthGuards, IdentityApi } from '../identity/index.js';
import type { JobsApi } from '../jobs/index.js';
import { PlatformRatingService } from './application/platform-rating-service.js';
import { ReviewService } from './application/review-service.js';
import { adminReviewRoutes, reviewRoutes } from './http/routes.js';
import { PrismaPlatformRatingRepository } from './infrastructure/prisma-platform-rating-repository.js';
import { PrismaReviewRepository } from './infrastructure/prisma-review-repository.js';
import './domain/events.js';

export { REVIEW_UPLOAD } from './application/review-service.js';

export interface ReviewsModule {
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
  const service = new ReviewService(
    new PrismaReviewRepository(deps.db),
    deps.jobs,
    deps.uploads,
    deps.events,
    deps.clock,
  );
  const askmico = new PlatformRatingService(
    new PrismaPlatformRatingRepository(deps.db),
    deps.jobs,
    deps.clock,
  );
  return {
    routes: [
      { path: '/reviews', router: reviewRoutes(service, askmico, deps) },
      { path: '/admin/reviews', router: adminReviewRoutes(askmico, deps.guards) },
    ],
  };
}
