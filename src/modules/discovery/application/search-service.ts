import type { AuthContext, Clock, GeoPoint } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { CustomersApi } from '../../customers/index.js';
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

/** Where results are measured from: an explicit point, else the signed-in customer's default address. */
export interface SearchOrigin {
  point: GeoPoint | null;
  state: string | null;
  area: string | null;
}

/** Provider search (S1, S3, S4): the best matches near the customer, four by default. */
export class SearchService {
  constructor(
    private readonly listings: ListingRepository,
    private readonly recent: RecentSearchRepository,
    private readonly catalog: CatalogApi,
    private readonly customers: CustomersApi,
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
      limit: input.limit ?? DEFAULT_RESULT_COUNT,
      now: this.clock.now(),
    };
    const hits = await this.listings.search(criteria);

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
