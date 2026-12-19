import type { RouteMount } from '../../container.js';
import type { GeoPoint } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createVendorsServices, type VendorsDependencies } from './application/services.js';
import { toPublicStore } from './application/views.js';
import { isPublic } from './domain/vendor.js';
import { storeRoutes } from './http/routes.js';
import './domain/events.js';

export { SHOP_CATEGORY_NAMES, SHOP_CATEGORY_SLUGS, type ShopCategory } from './domain/vendor.js';

export type PublicStore = Awaited<ReturnType<typeof toPublicStore>>;

// What other modules can ask the vendors module.
export interface VendorsApi {
  // The store page, or null if customers can't see the store yet (not live or not verified).
  publicStore(ownerId: string): Promise<PublicStore | null>;
  // Whether customers can buy from this vendor right now.
  isPublic(ownerId: string): Promise<boolean>;
  // What a verification case needs to know about the store.
  verificationSubject(ownerId: string): Promise<{
    name: string | null;
    address: string | null;
    baseState: string | null;
    baseArea: string | null;
    basePoint: GeoPoint | null;
    live: boolean;
  } | null>;
  setVerified(ownerId: string, verifiedAt: Date | null): Promise<void>;
}

export interface VendorsModule {
  routes: RouteMount[];
  api: VendorsApi;
}

export function createVendorsModule(deps: VendorsDependencies & { guards: AuthGuards }): VendorsModule {
  const services = createVendorsServices(deps);
  const api: VendorsApi = {
    async publicStore(ownerId) {
      const vendor = await services.vendors.find(ownerId);
      return vendor && isPublic(vendor) ? toPublicStore(services.store, vendor) : null;
    },
    async isPublic(ownerId) {
      const vendor = await services.vendors.find(ownerId);
      return vendor !== null && isPublic(vendor);
    },
    async verificationSubject(ownerId) {
      const vendor = await services.vendors.find(ownerId);
      return vendor
        ? {
            name: vendor.name,
            address: vendor.contact.address,
            baseState: vendor.baseState,
            baseArea: vendor.baseArea,
            basePoint: vendor.basePoint,
            live: vendor.status === 'live',
          }
        : null;
    },
    setVerified: (ownerId, verifiedAt) => services.store.setVerified(ownerId, verifiedAt),
  };
  return { api, routes: [{ path: '/vendors/me', router: storeRoutes(services, deps.guards) }] };
}
