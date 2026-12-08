import type { RouteMount } from '../../container.js';
import { approximate, type GeoPoint } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createCustomersServices, type CustomersDependencies } from './application/services.js';
import { customerRoutes } from './http/routes.js';

export interface CustomerLocation {
  state: string;
  area: string;
  // Rounded to about 110 m. The exact point never leaves the customers module.
  point: GeoPoint | null;
}

// What other modules can ask the customers module for.
export interface CustomersApi {
  getDefaultLocation(userId: string): Promise<CustomerLocation | null>;
  isReadyToPost(userId: string): Promise<boolean>;
}

export interface CustomersModule {
  routes: RouteMount[];
  api: CustomersApi;
}

export function createCustomersModule(deps: CustomersDependencies & { guards: AuthGuards }): CustomersModule {
  const services = createCustomersServices(deps);

  const api: CustomersApi = {
    async getDefaultLocation(userId) {
      const address = await services.repo.findDefaultAddress(userId);
      if (!address) return null;
      return {
        state: address.state,
        area: address.area,
        point: address.coordinates ? approximate(address.coordinates) : null,
      };
    },
    isReadyToPost: async (userId) => (await services.account.setup(userId)).readyToPost,
  };

  return {
    api,
    routes: [{ path: '/customers/me', router: customerRoutes(services, deps.guards, deps.identity) }],
  };
}
