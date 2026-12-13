import type { Logger } from '../../../shared/http/logger.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import { searchDocument } from '../domain/listing.js';
import type { ListingRepository } from '../domain/repositories.js';

// Keeps the search copy of each artisan in sync with their real profile.
export class ProjectionService {
  constructor(
    private readonly listings: ListingRepository,
    private readonly artisans: ArtisansApi,
    private readonly catalog: CatalogApi,
    private readonly logger: Logger,
  ) {}

  // A customer reviewed the artisan, so their rating changed.
  recordRating(providerId: string, rating: number, reviewCount: number, at: Date): Promise<void> {
    return this.listings.setRating(providerId, Math.round(rating * 10) / 10, reviewCount, at);
  }

  recordCompletedJob(providerId: string, at: Date): Promise<void> {
    return this.listings.addCompletedJob(providerId, at);
  }

  async refresh(providerId: string): Promise<void> {
    const listing = await this.artisans.getListing(providerId);
    if (!listing) {
      await this.listings.remove(providerId);
      return;
    }
    const [category, services] = await Promise.all([
      listing.categoryId ? this.catalog.getCategory(listing.categoryId) : null,
      this.catalog.getServices(listing.serviceIds),
    ]);
    const serviceNames = [...services.map((service) => service.name), ...listing.customServices];
    await this.listings.upsert({
      providerId,
      fullName: listing.fullName,
      photoKey: listing.photoKey,
      providerType: 'individual_artisan',
      categoryId: category?.id ?? null,
      categorySlug: category?.slug ?? null,
      categoryName: category?.name ?? null,
      serviceIds: services.map((service) => service.id),
      serviceNames,
      bio: listing.bio,
      yearsOfExperience: listing.yearsOfExperience,
      startingPrice: listing.startingPrice,
      workingHours: listing.workingHours,
      baseState: listing.baseState,
      baseArea: listing.baseArea,
      serviceAreas: listing.serviceAreas,
      location: listing.basePoint,
      travelRadiusKm: listing.travelRadiusKm,
      travelStateWide: listing.travelStateWide,
      verified: listing.verified,
      verifiedAt: listing.verifiedAt,
      idVerified: listing.idVerified,
      memberSince: listing.memberSince,
      searchDocument: searchDocument([
        listing.fullName,
        category?.name,
        ...serviceNames,
        listing.baseArea,
        ...listing.serviceAreas,
      ]),
    });
  }

  // Runs when an artisan changes something. If the refresh fails we log it instead of failing the artisan's
  // request; a rebuild fixes it later.
  async refreshQuietly(providerId: string): Promise<void> {
    try {
      await this.refresh(providerId);
    } catch (error) {
      this.logger.error({ err: error, providerId }, 'could not refresh provider listing');
    }
  }

  // Refreshes every artisan who should be in search and removes anyone who shouldn't be there anymore.
  async rebuild(): Promise<{ listed: number; removed: number }> {
    const ids = await this.artisans.listableIds();
    for (const id of ids) await this.refresh(id);
    const removed = await this.listings.removeAllExcept(ids);
    return { listed: ids.length, removed };
  }
}
