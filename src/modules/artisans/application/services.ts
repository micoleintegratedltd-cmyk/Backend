import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { ArtisanProfileRepository } from '../domain/repositories.js';
import { PrismaArtisanProfileRepository } from '../infrastructure/prisma-profile-repository.js';
import { ArtisanProfileService } from './profile-service.js';

export interface ArtisansDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  identity: IdentityApi;
  catalog: CatalogApi;
}

export interface ArtisanServices {
  identity: IdentityApi;
  catalog: CatalogApi;
  repo: ArtisanProfileRepository;
  profiles: ArtisanProfileService;
}

export function createArtisanServices(deps: ArtisansDependencies): ArtisanServices {
  const { db, events, uploads, identity, catalog } = deps;
  const repo = new PrismaArtisanProfileRepository(db);
  return {
    identity,
    catalog,
    repo,
    profiles: new ArtisanProfileService({ db, repo, identity, catalog, uploads, events }),
  };
}
