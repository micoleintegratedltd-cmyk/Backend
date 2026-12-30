import type { AuthContext, Clock, GeoPoint } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { PageStatsService } from './page-stats-service.js';
import {
  DEFAULT_RESULT_COUNT,
  type Availability,
  type ProviderType,
  type SearchCriteria,
} from '../domain/listing.js';
import type { ListingRepository, RecentSearchRepository } from '../domain/repositories.js';
import { toProviderCard } from './views.js';

export interface SearchInput {
  q?: string;
  category?: string;
  serviceId?: string;
  latitude?: number;
  longitude?: number;
  state?: string;
  providerTypes?: ProviderType[];
  verifiedOnly?: boolean;
  minRating?: number;
  minPrice?: number;
  maxPrice?: number;
  availability?: Availability;
  distanceKm?: number;
  limit?: number;
}

const RECENT_SEARCHES_KEPT = 10;

export interface MatchInput {
  categoryId: string;
  serviceId: string | null;
  point: GeoPoint | null;
  state: string | null;
  exclude: string[];
  limit: number;
}

// Where distances are measured from: the point that was sent, or else the signed-in customer's default
// address.
export interface SearchOrigin {
  point: GeoPoint | null;
  state: string | null;
  area: string | null;
}

// Finds the best artisans near the customer, four by default.
export class SearchService {
  constructor(
    private readonly listings: ListingRepository,
    private readonly recent: RecentSearchRepository,
    private readonly catalog: CatalogApi,
    private readonly customers: CustomersApi,
    private readonly pageStats: PageStatsService,
    private readonly uploads: Uploads,
    private readonly clock: Clock,
  ) {}

  async origin(auth: AuthContext | undefined, input: Pick<SearchInput, 'latitude' | 'longitude' | 'state'>) {
    const saved = auth?.role === 'customer' ? await this.customers.getDefaultLocation(auth.userId) : null;
    const explicit =
      input.latitude !== undefined && input.longitude !== undefined
        ? { latitude: input.latitude, longitude: input.longitude }
        : null;
    return {
      point: explicit ?? saved?.point ?? null,
      state: input.state ?? saved?.state ?? null,
      area: explicit ? null : (saved?.area ?? null),
    } satisfies SearchOrigin;
  }

  async search(input: SearchInput, auth?: AuthContext) {
    const origin = await this.origin(auth, input);
    const originView = { area: origin.area, state: origin.state, located: origin.point !== null };
    const category = input.category ? await this.categoryBySlug(input.category) : null;
    if (input.category && !category) return { origin: originView, results: [] };

    const criteria: SearchCriteria = {
      text: input.q?.trim() || null,
      categoryId: category?.id ?? null,
      serviceId: input.serviceId ?? null,
      point: origin.point,
      state: origin.state,
      providerTypes: input.providerTypes ?? [],
      verifiedOnly: input.verifiedOnly ?? false,
      minRating: input.minRating ?? null,
      minPrice: input.minPrice ?? null,
      maxPrice: input.maxPrice ?? null,
      availability: input.availability ?? 'any',
      maxDistanceKm: input.distanceKm ?? null,
      excludeIds: [],
      limit: input.limit ?? DEFAULT_RESULT_COUNT,
      now: this.clock.now(),
    };
    const hits = await this.listings.search(criteria);
    await this.pageStats.recordAppearances(hits.map((hit) => hit.listing.providerId));

    if (auth?.role === 'customer' && (criteria.text || category)) {
      await this.recent.record(
        auth.userId,
        { query: criteria.text, categoryId: category?.id ?? null, area: origin.area },
        RECENT_SEARCHES_KEPT,
      );
    }
    return {
      origin: originView,
      results: await Promise.all(hits.map((hit) => toProviderCard(this.uploads, hit))),
    };
  }

  // Picks the best artisans for a project: same trade, willing to travel to it, best first. If too few offer
  // the exact service, it tops up with others in the same trade.
  async match(input: MatchInput): Promise<{ providerId: string; distanceKm: number | null }[]> {
    const criteria: SearchCriteria = {
      text: null,
      categoryId: input.categoryId,
      serviceId: input.serviceId,
      point: input.point,
      state: input.state,
      providerTypes: [],
      verifiedOnly: false,
      minRating: null,
      minPrice: null,
      maxPrice: null,
      availability: 'any',
      maxDistanceKm: null,
      excludeIds: input.exclude,
      limit: input.limit,
      now: this.clock.now(),
    };
    const hits = await this.listings.search(criteria);
    if (hits.length < input.limit && input.serviceId) {
      const more = await this.listings.search({
        ...criteria,
        serviceId: null,
        excludeIds: [...input.exclude, ...hits.map((hit) => hit.listing.providerId)],
        limit: input.limit - hits.length,
      });
      hits.push(...more);
    }
    return hits.map((hit) => ({ providerId: hit.listing.providerId, distanceKm: hit.distanceKm }));
  }

  async listingOf(providerId: string) {
    const [hit] = await this.listings.findMany([providerId], null);
    return hit?.listing ?? null;
  }

  async cards(providerIds: string[], from: GeoPoint | null) {
    const hits = await this.listings.findMany(providerIds, from);
    return Promise.all(hits.map((hit) => toProviderCard(this.uploads, hit)));
  }

  async recentSearches(customerId: string) {
    const [searches, categories] = await Promise.all([
      this.recent.list(customerId, RECENT_SEARCHES_KEPT),
      this.catalog.listCategories(),
    ]);
    const names = new Map(categories.map((c) => [c.id, c]));
    return searches.map((search) => ({
      id: search.id,
      query: search.query,
      category: search.categoryId ? (names.get(search.categoryId)?.slug ?? null) : null,
      categoryName: search.categoryId ? (names.get(search.categoryId)?.name ?? null) : null,
      area: search.area,
      createdAt: search.createdAt,
    }));
  }

  clearRecentSearches(customerId: string): Promise<void> {
    return this.recent.clear(customerId);
  }

  private async categoryBySlug(slug: string) {
    return (await this.catalog.listCategories()).find((category) => category.slug === slug) ?? null;
  }
}
