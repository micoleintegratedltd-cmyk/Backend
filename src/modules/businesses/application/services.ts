import type { DecisionLog } from '../../../shared/audit/index.js';
import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { BusinessRepository, OfferingRepository } from '../domain/repositories.js';
import { PrismaBusinessRepository } from '../infrastructure/prisma-business-repository.js';
import { PrismaOfferingRepository } from '../infrastructure/prisma-offering-repository.js';
import { OfferingService } from './offering-service.js';
import { BusinessProfileService } from './profile-service.js';
import { OfferingReviewService } from './review-service.js';

export interface BusinessesDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  decisions: DecisionLog;
  identity: IdentityApi;
  catalog: CatalogApi;
}

export interface BusinessServices {
  identity: IdentityApi;
  catalog: CatalogApi;
  businesses: BusinessRepository;
  offeringRepo: OfferingRepository;
  profiles: BusinessProfileService;
  offerings: OfferingService;
  reviews: OfferingReviewService;
}

export function createBusinessServices(deps: BusinessesDependencies): BusinessServices {
  const { db, crypto, clock, events, uploads, decisions, identity, catalog } = deps;
  const businesses = new PrismaBusinessRepository(db, crypto.cipher);
  const offeringRepo = new PrismaOfferingRepository(db);
  const profiles = new BusinessProfileService({
    db,
    businesses,
    offerings: offeringRepo,
    identity,
    catalog,
    uploads,
    events,
    clock,
  });
  return {
    identity,
    catalog,
    businesses,
    offeringRepo,
    profiles,
    offerings: new OfferingService({
      db,
      businesses,
      offerings: offeringRepo,
      profiles,
      catalog,
      uploads,
      events,
      clock,
    }),
    reviews: new OfferingReviewService({ db, offerings: offeringRepo, decisions, events, clock }),
  };
}
