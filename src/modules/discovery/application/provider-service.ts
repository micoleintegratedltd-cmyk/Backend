import {
  DomainRuleError,
  NotFoundError,
  type AuthContext,
  type Clock,
} from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import { MAX_COMPARE, nextAvailable, type SearchHit } from '../domain/listing.js';
import type { ListingRepository, SavedProviderRepository } from '../domain/repositories.js';
import type { ListingSources } from './listing-sources.js';
import type { PageStatsService } from './page-stats-service.js';
import type { SearchService } from './search-service.js';
import { toProviderCard } from './views.js';

// A provider's public page, comparing providers side by side, and a customer's saved providers.
export class ProviderService {
  constructor(
    private readonly listings: ListingRepository,
    private readonly saved: SavedProviderRepository,
    private readonly sources: ListingSources,
    private readonly search: SearchService,
    private readonly pageStats: PageStatsService,
    private readonly uploads: Uploads,
    private readonly clock: Clock,
  ) {}

  async profile(providerId: string, auth?: AuthContext) {
    const origin = await this.search.origin(auth, {});
    const [hit] = await this.listings.findMany([providerId], origin.point);
    if (!hit) throw new NotFoundError('Provider');
    const { listing } = hit;
    const [portfolio, offerings] = await Promise.all([
      this.sources.portfolio(providerId, listing.providerType),
      this.sources.offerings(providerId, listing.providerType),
    ]);
    if (auth?.userId !== providerId) await this.pageStats.recordView(providerId);
    return {
      ...(await toProviderCard(this.uploads, hit)),
      yearsOfExperience: listing.yearsOfExperience,
      completedJobs: listing.completedJobs,
      responseMinutes: null,
      bio: listing.bio,
      services: listing.serviceNames,
      // The priced services on a business page; empty for artisans.
      offerings: await Promise.all(
        offerings.map(async ({ photoKeys, ...offering }) => ({
          ...offering,
          photoUrls: await Promise.all(photoKeys.map((key) => this.uploads.downloadUrl(key))),
        })),
      ),
      portfolio: await Promise.all(
        portfolio.map(async (photo) => ({
          id: photo.id,
          caption: photo.caption,
          url: await this.uploads.downloadUrl(photo.key),
        })),
      ),
      trust: {
        verified: listing.verified,
        idVerified: listing.idVerified,
        plan: listing.plan,
        rating: listing.rating,
        completedJobs: listing.completedJobs,
        responseRate: null,
        memberSince: listing.memberSince,
      },
      availability: {
        serviceAreas:
          listing.serviceAreas.length > 0 ? listing.serviceAreas : [listing.baseArea].filter(Boolean),
        travelRadiusKm: listing.travelRadiusKm,
        travelStateWide: listing.travelStateWide,
        workingHours: listing.workingHours,
        nextAvailable: nextAvailable(listing.workingHours, this.clock.now()),
      },
      contact: { phone: null, shownAfterBooking: true },
      saved: auth?.role === 'customer' ? await this.saved.isSaved(auth.userId, providerId) : false,
    };
  }

  async compare(providerIds: string[], auth?: AuthContext) {
    const ids = [...new Set(providerIds)];
    if (ids.length < 2 || ids.length > MAX_COMPARE) {
      throw new DomainRuleError('compare_size', `Pick between 2 and ${MAX_COMPARE} providers to compare.`);
    }
    const origin = await this.search.origin(auth, {});
    const hits = await this.listings.findMany(ids, origin.point);
    if (hits.length !== ids.length) throw new NotFoundError('Provider');
    return Promise.all(
      hits.map(async (hit) => ({
        ...(await toProviderCard(this.uploads, hit)),
        completedJobs: hit.listing.completedJobs,
        responseRate: null,
        responseMinutes: null,
        nextAvailable: nextAvailable(hit.listing.workingHours, this.clock.now()),
        payment: 'escrow',
      })),
    );
  }

  async save(customerId: string, providerId: string): Promise<void> {
    const [hit] = await this.listings.findMany([providerId], null);
    if (!hit) throw new NotFoundError('Provider');
    await this.saved.save(customerId, providerId);
  }

  unsave(customerId: string, providerId: string): Promise<void> {
    return this.saved.remove(customerId, providerId);
  }

  // The customer's saved artisans with a count per category for the filter chips. Artisans who are no longer
  // listed are left out.
  async listSaved(auth: AuthContext, category: string | null) {
    const origin = await this.search.origin(auth, {});
    const hits = await this.listings.findMany(await this.saved.list(auth.userId), origin.point);
    const counts = new Map<string, { slug: string; name: string; count: number }>();
    for (const { listing } of hits) {
      if (!listing.categorySlug || !listing.categoryName) continue;
      const entry = counts.get(listing.categorySlug) ?? {
        slug: listing.categorySlug,
        name: listing.categoryName,
        count: 0,
      };
      entry.count += 1;
      counts.set(listing.categorySlug, entry);
    }
    const shown = category ? hits.filter((hit: SearchHit) => hit.listing.categorySlug === category) : hits;
    return {
      total: hits.length,
      categories: [...counts.values()],
      providers: await Promise.all(shown.map((hit) => toProviderCard(this.uploads, hit))),
    };
  }
}
