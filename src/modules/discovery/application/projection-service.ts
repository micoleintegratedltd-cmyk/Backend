import type { Logger } from '../../../shared/http/logger.js';
import type { CatalogApi } from '../../catalog/index.js';
import { searchDocument } from '../domain/listing.js';
import type { ListingRepository } from '../domain/repositories.js';
import type { ListingSources } from './listing-sources.js';

// Keeps the search copy of each artisan and business in sync with their real profile.
export class ProjectionService {
  constructor(
    private readonly listings: ListingRepository,
    private readonly sources: ListingSources,
    private readonly catalog: CatalogApi,
    private readonly logger: Logger,
  ) {}

  // A customer reviewed the provider, so their rating changed.
  recordRating(providerId: string, rating: number, reviewCount: number, at: Date): Promise<void> {
    return this.listings.setRating(providerId, Math.round(rating * 10) / 10, reviewCount, at);
  }

  recordCompletedJob(providerId: string, at: Date): Promise<void> {
    return this.listings.addCompletedJob(providerId, at);
  }

  async refresh(providerId: string): Promise<void> {
    const listing = await this.sources.listing(providerId);
    if (!listing) {
      await this.listings.remove(providerId);
      return;
    }
    // One after the other: a refresh often runs inside the transaction that changed the provider.
    const category = listing.categoryId ? await this.catalog.getCategory(listing.categoryId) : null;
    const services = await this.catalog.getServices(listing.serviceIds);
    const serviceNames = [
      ...new Set([...services.map((service) => service.name), ...listing.extraServiceNames]),
    ];
    await this.listings.upsert({
      providerId,
      fullName: listing.fullName,
      photoKey: listing.photoKey,
      providerType: listing.providerType,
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
      plan: listing.plan,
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

  // Runs when a provider changes something. If the refresh fails we log it instead of failing the provider's
  // request; a rebuild fixes it later.
  async refreshQuietly(providerId: string): Promise<void> {
    try {
      await this.refresh(providerId);
    } catch (error) {
      this.logger.error({ err: error, providerId }, 'could not refresh provider listing');
    }
  }

  // Refreshes every provider who should be in search and removes anyone who shouldn't be there anymore.
  async rebuild(): Promise<{ listed: number; removed: number }> {
    const ids = await this.sources.listableIds();
    for (const id of ids) await this.refresh(id);
    const removed = await this.listings.removeAllExcept(ids);
    return { listed: ids.length, removed };
  }
}
