import type { RouteMount } from '../../container.js';
import type { GeoPoint } from '../../shared/kernel/index.js';
import type { MatchInput } from './application/search-service.js';
import type { WorkingDay } from './domain/listing.js';
import type { EventBus } from '../../shared/events/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createDiscoveryServices, type DiscoveryDependencies } from './application/services.js';
import { adminDiscoveryRoutes, discoveryRoutes } from './http/routes.js';

export { lagosClock, nextAvailable } from './domain/listing.js';
export type { MatchInput } from './application/search-service.js';

export interface ProviderCard {
  id: string;
  name: string;
  photoUrl: string | null;
  providerType: string;
  trade: string | null;
  category: string | null;
  area: string | null;
  rating: number;
  reviewCount: number;
  distanceKm: number | null;
  startingPrice: number | null;
  verified: boolean;
  idVerified: boolean;
  completedJobs: number;
}

// What other modules can ask the discovery module for.
export interface DiscoveryApi {
  rebuild(): Promise<{ listed: number; removed: number }>;
  // The best artisans for a job, best first.
  match(input: MatchInput): Promise<{ providerId: string; distanceKm: number | null }[]>;
  // Cards for these artisans, in the order asked. Artisans who aren't listed are left out.
  cards(providerIds: string[], from: GeoPoint | null): Promise<ProviderCard[]>;
  // The provider's working days and hours, from their public page. Empty when they aren't listed.
  workingHours(providerId: string): Promise<WorkingDay[]>;
  // Page views and search appearances over the last few days, today included.
  pageStats(
    providerId: string,
    days: number,
  ): Promise<{ from: string; to: string; views: number; appearances: number }>;
}

export interface DiscoveryModule {
  routes: RouteMount[];
  api: DiscoveryApi;
}

export function createDiscoveryModule(
  deps: DiscoveryDependencies & { guards: AuthGuards; events: EventBus },
): DiscoveryModule {
  const services = createDiscoveryServices(deps);
  deps.events.subscribe('artisans.listing_changed', ({ userId }) =>
    services.projection.refreshQuietly(userId),
  );
  deps.events.subscribe('businesses.listing_changed', ({ ownerId }) =>
    services.projection.refreshQuietly(ownerId),
  );
  deps.events.subscribe('artisans.kyc_completed', ({ userId }) => services.projection.refreshQuietly(userId));
  deps.events.subscribe('identity.account_status_changed', ({ userId }) =>
    services.projection.refreshQuietly(userId),
  );
  deps.events.subscribe('reviews.provider_rated', ({ providerId, rating, reviewCount }) =>
    services.projection.recordRating(providerId, rating, reviewCount, deps.clock.now()),
  );
  deps.events.subscribe('jobs.completed', ({ providerId }) =>
    services.projection.recordCompletedJob(providerId, deps.clock.now()),
  );

  return {
    api: {
      rebuild: () => services.projection.rebuild(),
      match: (input) => services.search.match(input),
      cards: (ids, from) => services.search.cards(ids, from),
      workingHours: async (providerId) => (await services.search.listingOf(providerId))?.workingHours ?? [],
      pageStats: (providerId, days) => services.pageStats.lastDays(providerId, days),
    },
    routes: [
      { path: '/discovery', router: discoveryRoutes(services, deps.guards) },
      { path: '/admin/discovery', router: adminDiscoveryRoutes(services, deps.guards) },
    ],
  };
}
