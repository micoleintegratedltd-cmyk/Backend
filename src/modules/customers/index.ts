import type { RouteMount } from '../../container.js';
import { approximate, type GeoPoint } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createCustomersServices, type CustomersDependencies } from './application/services.js';
import { customerRoutes } from './http/routes.js';

export { AVATAR_UPLOAD } from './application/profile-service.js';

export interface CustomerLocation {
  state: string;
  area: string;
  // Rounded to about 110 m. The exact point never leaves the customers module.
  point: GeoPoint | null;
}

// A saved address with its exact street and point. Only for a job the customer has agreed to.
export interface CustomerAddressDetails {
  id: string;
  label: string;
  state: string;
  area: string;
  line: string;
  landmark: string | null;
  coordinates: GeoPoint | null;
}

export interface CustomerContactSettings {
  inApp: boolean;
  email: boolean;
  sms: boolean;
  quietHours: { enabled: boolean; from: string | null; to: string | null };
}

// What other modules can ask the customers module for.
export interface CustomersApi {
  getDefaultLocation(userId: string): Promise<CustomerLocation | null>;
  isReadyToPost(userId: string): Promise<boolean>;
  // The address with this id, or the default one when no id is given.
  getAddress(userId: string, addressId: string | null): Promise<CustomerAddressDetails | null>;
  getContactSettings(userId: string): Promise<CustomerContactSettings>;
  hasProfile(userId: string): Promise<boolean>;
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
    async getAddress(userId, addressId) {
      const address = addressId
        ? await services.repo.findAddress(userId, addressId)
        : await services.repo.findDefaultAddress(userId);
      if (!address) return null;
      const { id, label, state, area, line, landmark, coordinates } = address;
      return { id, label, state, area, line, landmark, coordinates };
    },
    async getContactSettings(userId) {
      const { inApp, email, sms, quietHours } = await services.repo.getNotifications(userId);
      return { inApp, email, sms, quietHours };
    },
    hasProfile: (userId) => services.repo.hasProfile(userId),
  };

  return {
    api,
    routes: [{ path: '/customers/me', router: customerRoutes(services, deps.guards, deps.identity) }],
  };
}
