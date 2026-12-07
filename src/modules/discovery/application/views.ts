import type { Uploads } from '../../../shared/storage/index.js';
import type { SearchHit } from '../domain/listing.js';

/** The provider card used in search results, nearby lists and saved providers (S1, S3, PV4). */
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
  };
}
