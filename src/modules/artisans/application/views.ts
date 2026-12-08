import { NotFoundError } from '../../../shared/kernel/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { ArtisanDocument } from '../domain/documents.js';
import type { KycCheck } from '../domain/kyc.js';
import type { StoredReview } from '../domain/repositories.js';
import {
  missingBasicProfileFields,
  profileCompleteness,
  type ArtisanProfile,
  type PortfolioPhoto,
} from '../domain/profile.js';
import type { ArtisanProfileService } from './profile-service.js';

export interface ViewDeps {
  identity: IdentityApi;
  catalog: CatalogApi;
  profiles: ArtisanProfileService;
}

// What the artisan sees of their own profile, with readable names for their trade and specialties.
export async function describeProfile(deps: ViewDeps, profile: ArtisanProfile) {
  const [user, category, services, photoUrl] = await Promise.all([
    deps.identity.getUser(profile.userId),
    profile.categoryId ? deps.catalog.getCategory(profile.categoryId) : null,
    deps.catalog.getServices(profile.serviceIds),
    deps.profiles.photoUrl(profile),
  ]);
  if (!user) throw new NotFoundError('Account');
  return {
    fullName: user.fullName,
    photoUrl,
    bio: profile.bio,
    yearsOfExperience: profile.yearsOfExperience,
    category,
    services,
    customServices: profile.customServices,
    startingPrice: profile.startingPrice,
    workingHours: profile.workingHours,
    serviceArea: {
      state: profile.baseState,
      area: profile.baseArea,
      point: profile.basePoint,
      areas: profile.serviceAreas,
      travelRadiusKm: profile.travelRadiusKm,
      travelStateWide: profile.travelStateWide,
    },
    status: profile.status,
    completeness: profileCompleteness(profile),
    missingForSubmission: missingBasicProfileFields(profile),
  };
}

export async function describePortfolio(profiles: ArtisanProfileService, photos: PortfolioPhoto[]) {
  return Promise.all(
    photos.map(async (photo) => ({
      id: photo.id,
      caption: photo.caption,
      url: await profiles.photoUrl({ photoKey: photo.key }),
      createdAt: photo.createdAt,
    })),
  );
}

export const toKycView = (check: KycCheck) => ({
  id: check.id,
  status: check.status,
  reason: check.reason,
  nin: check.ninMask,
  submittedAt: check.submittedAt,
  completedAt: check.completedAt,
});

export const toDocumentView = (document: ArtisanDocument, url: string) => ({
  id: document.id,
  kind: document.kind,
  fileName: document.fileName,
  contentType: document.contentType,
  size: document.size,
  url,
  createdAt: document.createdAt,
});

export const toReviewView = (review: StoredReview, signatureValid: boolean) => ({
  id: review.id,
  decision: review.decision,
  reason: review.reason,
  reviewerId: review.reviewerId,
  signatureAlgorithm: review.signatureAlgorithm,
  signatureKeyId: review.signatureKeyId,
  signatureValid,
  createdAt: review.createdAt,
});
