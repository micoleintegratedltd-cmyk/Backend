import type { RouteMount } from '../../container.js';
import type { GeoPoint } from '../../shared/kernel/index.js';
import type { AuthGuards } from '../identity/index.js';
import { isListable, LISTED_STATUSES, type WorkingDay } from './domain/profile.js';
import { createArtisanServices, type ArtisansDependencies } from './application/services.js';
import { adminArtisanRoutes, applicationRoutes, documentRoutes } from './http/application-routes.js';
import { artisanProfileRoutes } from './http/routes.js';
import { kycRoutes, verificationRoutes, webhookRoutes } from './http/verification-routes.js';
import './domain/events.js';

export { ARTISAN_PHOTO_UPLOAD, PORTFOLIO_UPLOAD } from './application/profile-service.js';
export { DOCUMENT_UPLOAD } from './application/document-service.js';

export type { KycProvider, BiometricKycRequest, KycJobState } from './application/ports.js';
export { SmileIdKycProvider, type SmileIdConfig } from './infrastructure/smile-id-kyc-provider.js';

export type { WorkingDay } from './domain/profile.js';
export { TRAVEL_RADII_KM } from './domain/profile.js';

// Everything discovery shows about an artisan. Contact details are left out on purpose.
export interface ArtisanListing {
  userId: string;
  fullName: string;
  photoKey: string | null;
  bio: string | null;
  yearsOfExperience: number | null;
  categoryId: string | null;
  serviceIds: string[];
  customServices: string[];
  startingPrice: number | null;
  workingHours: WorkingDay[];
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  serviceAreas: string[];
  travelRadiusKm: number | null;
  travelStateWide: boolean;
  verified: boolean;
  verifiedAt: Date | null;
  idVerified: boolean;
  memberSince: Date;
}

// What a verification officer and admin need to check an artisan. The workshop address is only for them.
export interface ArtisanVerificationSubject {
  userId: string;
  fullName: string | null;
  categoryId: string | null;
  serviceIds: string[];
  customServices: string[];
  yearsOfExperience: number | null;
  address: string | null;
  baseState: string | null;
  baseArea: string | null;
  basePoint: GeoPoint | null;
  idType: string | null;
  identityCheck: string | null;
}

// What other modules can ask the artisans module for.
export interface ArtisansApi {
  // The artisan's public listing, or null if they shouldn't appear in search (like a suspended account).
  getListing(userId: string): Promise<ArtisanListing | null>;
  listableIds(): Promise<string[]>;
  portfolio(userId: string): Promise<{ id: string; key: string; caption: string | null }[]>;
  hasProfile(userId: string): Promise<boolean>;
  verificationSubject(userId: string): Promise<ArtisanVerificationSubject | null>;
  // The ID and certificates the artisan uploaded, with short-lived links.
  documents(userId: string): Promise<{ id: string; kind: string; fileName: string | null; url: string }[]>;
  // Records admin's approve or reject decision on a submitted application.
  decide(
    reviewerId: string,
    userId: string,
    decision: 'approved' | 'rejected',
    reason: string | null,
  ): Promise<void>;
  // NIN fingerprints from identity checks sent since the given time (all of them for null), and who used
  // each one. They match the verification centre's ID number fingerprints.
  idNumberKeys(since: Date | null): Promise<string[]>;
  idNumberHolders(keys: string[]): Promise<{ key: string; userId: string }[]>;
}

export interface ArtisansModule {
  routes: RouteMount[];
  api: ArtisansApi;
}

export function createArtisansModule(deps: ArtisansDependencies & { guards: AuthGuards }): ArtisansModule {
  const services = createArtisanServices(deps);

  const api: ArtisansApi = {
    async getListing(userId) {
      const profile = await services.repo.find(userId);
      if (!profile || !isListable(profile)) return null;
      // One after the other, since this runs inside other modules' transactions.
      const user = await deps.identity.getUser(userId);
      const kyc = await services.kyc.latest(userId);
      if (user?.status !== 'active') return null;
      return {
        userId,
        fullName: user.fullName,
        photoKey: profile.photoKey,
        bio: profile.bio,
        yearsOfExperience: profile.yearsOfExperience,
        categoryId: profile.categoryId,
        serviceIds: profile.serviceIds,
        customServices: profile.customServices,
        startingPrice: profile.startingPrice,
        workingHours: profile.workingHours,
        baseState: profile.baseState,
        baseArea: profile.baseArea,
        basePoint: profile.basePoint,
        serviceAreas: profile.serviceAreas,
        travelRadiusKm: profile.travelRadiusKm,
        travelStateWide: profile.travelStateWide,
        verified: profile.status === 'approved',
        verifiedAt: profile.verifiedAt,
        idVerified: kyc?.status === 'clear',
        memberSince: profile.createdAt,
      };
    },
    listableIds: () => services.repo.listIdsWithStatus(LISTED_STATUSES),
    hasProfile: async (userId) => (await services.repo.find(userId)) !== null,
    async verificationSubject(userId) {
      const [profile, info, kyc, user] = await Promise.all([
        services.repo.find(userId),
        services.verification.get(userId),
        services.kyc.latest(userId),
        deps.identity.getUser(userId),
      ]);
      if (!profile) return null;
      const workshop = info.workshop;
      return {
        userId,
        fullName: user?.fullName ?? null,
        categoryId: profile.categoryId,
        serviceIds: profile.serviceIds,
        customServices: profile.customServices,
        yearsOfExperience: profile.yearsOfExperience,
        address: workshop ? [workshop.line, workshop.landmark].filter(Boolean).join(', ') : null,
        baseState: workshop?.state ?? profile.baseState,
        baseArea: workshop?.area ?? profile.baseArea,
        basePoint: workshop?.coordinates ?? profile.basePoint,
        idType: info.idType,
        identityCheck: kyc?.status ?? null,
      };
    },
    documents: async (userId) =>
      Promise.all(
        (await services.documents.list(userId)).map(async (doc) => ({
          id: doc.id,
          kind: doc.kind,
          fileName: doc.fileName,
          url: await services.documents.downloadUrl(doc),
        })),
      ),
    decide: async (reviewerId, userId, decision, reason) => {
      await services.reviews.decide(reviewerId, userId, decision, reason);
    },
    portfolio: async (userId) =>
      (await services.profiles.listPortfolio(userId)).map(({ id, key, caption }) => ({ id, key, caption })),
    idNumberKeys: (since) => services.kyc.ninKeys(since),
    idNumberHolders: (keys) => services.kyc.ninHolders(keys),
  };

  return {
    api,
    routes: [
      { path: '/artisans/me/kyc', router: kycRoutes(services, deps.guards), bodyLimit: '8mb' },
      { path: '/webhooks', router: webhookRoutes(services), bodyLimit: '1mb' },
      { path: '/artisans/me/verification', router: verificationRoutes(services, deps.guards) },
      { path: '/artisans/me/documents', router: documentRoutes(services, deps.guards) },
      { path: '/artisans/me/application', router: applicationRoutes(services, deps.guards) },
      { path: '/admin/artisans', router: adminArtisanRoutes(services, deps.guards) },
      { path: '/artisans/me', router: artisanProfileRoutes(services, deps.guards) },
    ],
  };
}
