import type { RouteMount } from '../../container.js';
import type { EventBus } from '../../shared/events/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createDiscoveryServices, type DiscoveryDependencies } from './application/services.js';
import { adminDiscoveryRoutes, discoveryRoutes } from './http/routes.js';

export { lagosClock, nextAvailable } from './domain/listing.js';

// What other modules can ask the discovery module for.
export interface DiscoveryApi {
  rebuild(): Promise<{ listed: number; removed: number }>;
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
  deps.events.subscribe('artisans.kyc_completed', ({ userId }) => services.projection.refreshQuietly(userId));

  return {
    api: { rebuild: () => services.projection.rebuild() },
    routes: [
      { path: '/discovery', router: discoveryRoutes(services, deps.guards) },
      { path: '/admin/discovery', router: adminDiscoveryRoutes(services, deps.guards) },
    ],
  };
}
