import type { RouteMount } from '../../container.js';
import { distanceKm, type GeoPoint } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createVendorsServices, type VendorsDependencies } from './application/services.js';
import { toPublicStore } from './application/views.js';
import { isPublic } from './domain/vendor.js';
import { storeRoutes } from './http/routes.js';
import './domain/events.js';

export type PublicStore = Awaited<ReturnType<typeof toPublicStore>>;

// What other modules can ask the vendors module.
export interface VendorsApi {
  // The store page, or null if customers can't see the store yet (not live or not verified).
  publicStore(ownerId: string): Promise<PublicStore | null>;
  // Whether customers can buy from this vendor right now.
  isPublic(ownerId: string): Promise<boolean>;
  // Which of these vendors customers can see.
  publicIds(ownerIds: string[]): Promise<Set<string>>;
  // Public stores within the distance, nearest first.
  nearby(point: GeoPoint, radiusKm: number, limit: number): Promise<(PublicStore & { distanceKm: number })[]>;
  // What checkout needs: where the vendor delivers, at what fee, and whether pickup is free.
  delivery(ownerId: string): Promise<{
    offersPickup: boolean;
    areas: string[];
    sameDayFeeKobo: number | null;
    standardFeeKobo: number | null;
    vatRegistered: boolean;
  } | null>;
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
  // The store's name, whether or not customers can see it now. For orders already placed.
  storeName(ownerId: string): Promise<string | null>;
  // Adds a customer's star rating from a review.
  addRating(ownerId: string, rating: number): Promise<void>;
  // Takes back a rating whose review AskMico hid.
  removeRating(ownerId: string, rating: number): Promise<void>;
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
    async publicIds(ownerIds) {
      const wanted = new Set(ownerIds);
      return new Set(
        (await services.vendors.listPublic()).map((v) => v.ownerId).filter((id) => wanted.has(id)),
      );
    },
    async nearby(point, radiusKm, limit) {
      const stores = (await services.vendors.listPublic())
        .flatMap((vendor) => {
          if (!vendor.basePoint) return [];
          const km = distanceKm(point, vendor.basePoint);
          return km <= radiusKm ? [{ vendor, km }] : [];
        })
        .sort((a, b) => a.km - b.km)
        .slice(0, limit);
      return Promise.all(
        stores.map(async ({ vendor, km }) => ({
          ...(await toPublicStore(services.store, vendor)),
          distanceKm: Math.round(km * 10) / 10,
        })),
      );
    },
    async delivery(ownerId) {
      const vendor = await services.vendors.find(ownerId);
      return vendor && isPublic(vendor)
        ? {
            offersPickup: vendor.offersPickup,
            areas: vendor.deliveryAreas,
            sameDayFeeKobo: vendor.sameDayFeeKobo,
            standardFeeKobo: vendor.standardFeeKobo,
            vatRegistered: vendor.vatRegistered,
          }
        : null;
    },
    setVerified: (ownerId, verifiedAt) => services.store.setVerified(ownerId, verifiedAt),
    addRating: (ownerId, rating) => services.vendors.addRating(ownerId, rating),
    removeRating: (ownerId, rating) => services.vendors.removeRating(ownerId, rating),
    storeName: async (ownerId) => (await services.vendors.find(ownerId))?.name ?? null,
  };
  return { api, routes: [{ path: '/vendors/me', router: storeRoutes(services, deps.guards) }] };
}
