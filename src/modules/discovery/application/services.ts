import type { Database } from '../../../shared/database/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { CustomersApi } from '../../customers/index.js';
import {
  PrismaRecentSearchRepository,
  PrismaSavedProviderRepository,
} from '../infrastructure/prisma-customer-repositories.js';
import { PrismaListingRepository } from '../infrastructure/prisma-listing-repository.js';
import { ProjectionService } from './projection-service.js';
import { ProviderService } from './provider-service.js';
import { SearchService } from './search-service.js';

export interface DiscoveryDependencies {
  db: Database;
  clock: Clock;
  logger: Logger;
  uploads: Uploads;
  artisans: ArtisansApi;
  catalog: CatalogApi;
  customers: CustomersApi;
}

export interface DiscoveryServices {
  projection: ProjectionService;
  search: SearchService;
  providers: ProviderService;
}

export function createDiscoveryServices(deps: DiscoveryDependencies): DiscoveryServices {
  const { db, clock, logger, uploads, artisans, catalog, customers } = deps;
  const listings = new PrismaListingRepository(db);
  const search = new SearchService(
    listings,
    new PrismaRecentSearchRepository(db),
    catalog,
    customers,
    uploads,
    clock,
  );
  return {
    projection: new ProjectionService(listings, artisans, catalog, logger),
    search,
    providers: new ProviderService(
      listings,
      new PrismaSavedProviderRepository(db),
      artisans,
      search,
      uploads,
      clock,
    ),
  };
}
