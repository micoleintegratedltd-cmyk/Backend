import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { CustomersApi } from '../../customers/index.js';
import {
  PrismaRecentSearchRepository,
  PrismaSavedProviderRepository,
} from '../infrastructure/prisma-customer-repositories.js';
import { PrismaFeaturedRepository } from '../infrastructure/prisma-featured-repository.js';
import { PrismaListingRepository } from '../infrastructure/prisma-listing-repository.js';
import { PrismaPageStatRepository } from '../infrastructure/prisma-page-stat-repository.js';
import { FeaturedService } from './featured-service.js';
import { ListingSources } from './listing-sources.js';
import { PageStatsService } from './page-stats-service.js';
import { ProjectionService } from './projection-service.js';
import { ProviderService } from './provider-service.js';
import { SearchService } from './search-service.js';

export interface DiscoveryDependencies {
  db: Database;
  clock: Clock;
  logger: Logger;
  uploads: Uploads;
  artisans: ArtisansApi;
  businesses: BusinessesApi;
  catalog: CatalogApi;
  customers: CustomersApi;
}

export interface DiscoveryServices {
  projection: ProjectionService;
  search: SearchService;
  providers: ProviderService;
  pageStats: PageStatsService;
  featured: FeaturedService;
}

export function createDiscoveryServices(deps: DiscoveryDependencies): DiscoveryServices {
  const { db, clock, logger, uploads, catalog, customers } = deps;
  const listings = new PrismaListingRepository(db);
  const sources = new ListingSources(deps.artisans, deps.businesses, clock);
  const pageStats = new PageStatsService(new PrismaPageStatRepository(db), clock, logger);
  const search = new SearchService(
    listings,
    new PrismaRecentSearchRepository(db),
    catalog,
    customers,
    pageStats,
    uploads,
    clock,
  );
  return {
    projection: new ProjectionService(listings, sources, catalog, logger),
    search,
    pageStats,
    featured: new FeaturedService(db, new PrismaFeaturedRepository(db), search, clock),
    providers: new ProviderService(
      listings,
      new PrismaSavedProviderRepository(db),
      sources,
      search,
      pageStats,
      uploads,
      clock,
    ),
  };
}
