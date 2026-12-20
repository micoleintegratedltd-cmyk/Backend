import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { VendorRepository } from '../domain/repositories.js';
import { PrismaVendorRepository } from '../infrastructure/prisma-vendor-repository.js';
import { StoreService } from './store-service.js';

export interface VendorsDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  catalog: CatalogApi;
}

export interface VendorsServices {
  vendors: VendorRepository;
  store: StoreService;
}

export function createVendorsServices(deps: VendorsDependencies): VendorsServices {
  const vendors = new PrismaVendorRepository(deps.db, deps.crypto.cipher);
  return {
    vendors,
    store: new StoreService({
      db: deps.db,
      catalog: deps.catalog,
      vendors,
      uploads: deps.uploads,
      events: deps.events,
      clock: deps.clock,
    }),
  };
}
