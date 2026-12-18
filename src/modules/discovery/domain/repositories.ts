import type { ProviderListing, SearchCriteria, SearchHit } from './listing.js';

export type ListingInput = Omit<ProviderListing, 'rating' | 'reviewCount' | 'completedJobs'> & {
  searchDocument: string;
};

export interface ListingRepository {
  upsert(listing: ListingInput): Promise<void>;
  remove(providerId: string): Promise<void>;
  removeAllExcept(providerIds: string[]): Promise<number>;
  search(criteria: SearchCriteria): Promise<SearchHit[]>;
  findMany(providerIds: string[], from: SearchCriteria['point']): Promise<SearchHit[]>;
  setRating(providerId: string, rating: number, reviewCount: number, at: Date): Promise<void>;
  addCompletedJob(providerId: string, at: Date): Promise<void>;
}

export interface SavedProviderRepository {
  save(customerId: string, providerId: string): Promise<void>;
  remove(customerId: string, providerId: string): Promise<void>;
  list(customerId: string): Promise<string[]>;
  isSaved(customerId: string, providerId: string): Promise<boolean>;
}

export interface RecentSearch {
  id: string;
  query: string | null;
  categoryId: string | null;
  area: string | null;
  createdAt: Date;
}

export interface RecentSearchRepository {
  record(customerId: string, search: Omit<RecentSearch, 'id' | 'createdAt'>, keep: number): Promise<void>;
  list(customerId: string, limit: number): Promise<RecentSearch[]>;
  clear(customerId: string): Promise<void>;
}

export interface PageStatTotals {
  views: number;
  appearances: number;
}

export interface PageStatRepository {
  // Days are Lagos calendar days, written as YYYY-MM-DD.
  addView(providerId: string, day: string): Promise<void>;
  addAppearances(providerIds: string[], day: string): Promise<void>;
  totals(providerId: string, fromDay: string, toDay: string): Promise<PageStatTotals>;
}
