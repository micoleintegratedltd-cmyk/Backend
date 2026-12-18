import type { Uploads } from '../../../shared/storage/index.js';
import type { SearchHit } from '../domain/listing.js';

// The artisan card used in search results, nearby lists and saved artisans.
export async function toProviderCard(uploads: Uploads, { listing, distanceKm }: SearchHit) {
  return {
    id: listing.providerId,
    name: listing.fullName,
    photoUrl: listing.photoKey ? await uploads.downloadUrl(listing.photoKey) : null,
    providerType: listing.providerType,
    trade: listing.categoryName,
    category: listing.categorySlug,
    area: listing.baseArea,
    rating: listing.rating,
    reviewCount: listing.reviewCount,
    distanceKm,
    startingPrice: listing.startingPrice,
    verified: listing.verified,
    idVerified: listing.idVerified,
    plan: listing.plan,
    featured: listing.plan === 'plus',
    completedJobs: listing.completedJobs,
  };
}
