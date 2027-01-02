import type { RouteMount } from '../../container.js';
import type { GeoPoint } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { createBusinessServices, type BusinessesDependencies } from './application/services.js';
import type { BusinessPlan, BusinessType, WorkingDay } from './domain/business.js';
import type { PriceUnit } from './domain/offering.js';
import { adminBusinessRoutes, businessRoutes } from './http/routes.js';
import './domain/events.js';

export { LOGO_UPLOAD, BUSINESS_PORTFOLIO_UPLOAD } from './application/profile-service.js';
export { OFFERING_PHOTO_UPLOAD } from './application/offering-service.js';

// Everything discovery shows about a business. Contact details and the street address are left out on purpose.
export interface BusinessListing {
  ownerId: string;
  type: BusinessType;
  name: string;
  logoKey: string | null;
  description: string | null;
  categoryId: string | null;
  // Catalog subcategories of the live services, and the titles the business gave them.
  serviceIds: string[];
  serviceTitles: string[];
  // The lowest starting price across the live services, in naira.
  startingPrice: number | null;
  foundedYear: number | null;
  workingHours: WorkingDay[];
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  serviceAreas: string[];
  travelRadiusKm: number | null;
  travelStateWide: boolean;
  verifiedAt: Date | null;
  plan: BusinessPlan;
  memberSince: Date;
}

// A live service as customers see it on the business page.
export interface PublicOffering {
  id: string;
  title: string;
  categoryId: string;
  serviceId: string;
  description: string | null;
  included: string[];
  startingPrice: number | null;
  priceUnit: PriceUnit | null;
  duration: string | null;
  serviceAreas: string[];
  photoKeys: string[];
}

// What a verification officer and admin need to check a business: who owns it, what it offers and where it
// works. The street address is only for them.
export interface BusinessVerificationSubject {
  ownerId: string;
  type: BusinessType;
  name: string | null;
  categoryId: string | null;
  serviceTitles: string[];
  address: string | null;
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  live: boolean;
}

// What other modules can ask the businesses module for.
export interface BusinessesApi {
  // The business's public listing, or null if it shouldn't appear in search (like a draft page).
  getListing(ownerId: string): Promise<BusinessListing | null>;
  listableIds(): Promise<string[]>;
  portfolio(ownerId: string): Promise<{ id: string; key: string; caption: string | null }[]>;
  offerings(ownerId: string): Promise<PublicOffering[]>;
  verificationSubject(ownerId: string): Promise<BusinessVerificationSubject | null>;
  // Set when admin approves the business's verification, cleared when it loses approval.
  setVerified(ownerId: string, verifiedAt: Date | null): Promise<void>;
  // Who owns a business and what it needs for a premium plan, or null if the user has no business.
  planSubject(
    ownerId: string,
  ): Promise<{ ownerId: string; name: string | null; verified: boolean; plan: BusinessPlan } | null>;
  setPlan(ownerId: string, plan: BusinessPlan): Promise<void>;
  // A service as the trust and safety team sees it.
  describeService(id: string): Promise<{ id: string; ownerId: string; title: string; status: string } | null>;
  // Takes a service off the page for good after a report, as when admin rejects it.
  takeDownService(adminId: string, id: string, note: string): Promise<void>;
}

export interface BusinessesModule {
  routes: RouteMount[];
  api: BusinessesApi;
}

export function createBusinessesModule(
  deps: BusinessesDependencies & { guards: AuthGuards },
): BusinessesModule {
  const services = createBusinessServices(deps);

  const offerings = async (ownerId: string): Promise<PublicOffering[]> =>
    (await services.offeringRepo.list(ownerId, ['live'])).map((offering) => ({
      id: offering.id,
      title: offering.title,
      categoryId: offering.categoryId,
      serviceId: offering.serviceId,
      description: offering.description,
      included: offering.included,
      startingPrice: offering.startingPrice,
      priceUnit: offering.priceUnit,
      duration: offering.duration,
      serviceAreas: offering.serviceAreas,
      photoKeys: offering.photos.map((photo) => photo.key),
    }));

  const api: BusinessesApi = {
    async getListing(ownerId) {
      const business = await services.businesses.find(ownerId);
      if (!business || business.status !== 'live' || !business.name) return null;
      // One after the other, since this runs inside other modules' transactions.
      const user = await deps.identity.getUser(ownerId);
      const live = await offerings(ownerId);
      if (user?.status !== 'active' || live.length === 0) return null;
      const prices = live.flatMap((offering) =>
        offering.startingPrice === null ? [] : [offering.startingPrice],
      );
      return {
        ownerId,
        type: business.type,
        name: business.name,
        logoKey: business.logoKey,
        description: business.description,
        categoryId: business.categoryId,
        serviceIds: [...new Set(live.map((offering) => offering.serviceId))],
        serviceTitles: live.map((offering) => offering.title),
        startingPrice: prices.length > 0 ? Math.min(...prices) : null,
        foundedYear: business.foundedYear,
        workingHours: business.workingHours,
        baseState: business.baseState,
        baseArea: business.baseArea,
        basePoint: business.basePoint,
        serviceAreas: business.serviceAreas,
        travelRadiusKm: business.travelRadiusKm,
        travelStateWide: business.travelStateWide,
        verifiedAt: business.verifiedAt,
        plan: business.plan,
        memberSince: business.createdAt,
      };
    },
    listableIds: () => services.businesses.listIdsWithStatus('live'),
    portfolio: async (ownerId) =>
      (await services.profiles.listPortfolio(ownerId)).map(({ id, key, caption }) => ({ id, key, caption })),
    offerings,
    async verificationSubject(ownerId) {
      const business = await services.businesses.find(ownerId);
      if (!business) return null;
      const live = await services.offeringRepo.list(ownerId, ['live']);
      return {
        ownerId,
        type: business.type,
        name: business.name,
        categoryId: business.categoryId,
        serviceTitles: live.map((offering) => offering.title),
        address: business.contact.address,
        baseState: business.baseState,
        baseArea: business.baseArea,
        basePoint: business.basePoint,
        live: business.status === 'live',
      };
    },
    setVerified: (ownerId, verifiedAt) => services.profiles.setVerified(ownerId, verifiedAt),
    async planSubject(ownerId) {
      const business = await services.businesses.find(ownerId);
      return business
        ? { ownerId, name: business.name, verified: business.verifiedAt !== null, plan: business.plan }
        : null;
    },
    setPlan: (ownerId, plan) => services.profiles.setPlan(ownerId, plan),
    async describeService(id) {
      const offering = await services.offeringRepo.find(id);
      return offering
        ? { id: offering.id, ownerId: offering.ownerId, title: offering.title, status: offering.status }
        : null;
    },
    async takeDownService(adminId, id, note) {
      const offering = await services.offeringRepo.find(id);
      if (offering?.status === 'live' || offering?.status === 'returned') {
        await services.reviews.reject(adminId, id, note);
      }
    },
  };

  return {
    api,
    routes: [
      { path: '/businesses/me', router: businessRoutes(services, deps.guards) },
      { path: '/admin/businesses', router: adminBusinessRoutes(services, deps.guards) },
    ],
  };
}
