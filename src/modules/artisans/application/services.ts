import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { ArtisanProfileRepository } from '../domain/repositories.js';
import { PrismaArtisanProfileRepository } from '../infrastructure/prisma-profile-repository.js';
import {
  PrismaKycRepository,
  PrismaVerificationRepository,
} from '../infrastructure/prisma-verification-repository.js';
import { KycService } from './kyc-service.js';
import type { KycProvider } from './ports.js';
import { ArtisanProfileService } from './profile-service.js';
import { VerificationService } from './verification-service.js';

export interface ArtisansDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  rateLimiter: RateLimiter;
  uploads: Uploads;
  kycProvider: KycProvider;
  identity: IdentityApi;
  catalog: CatalogApi;
}

export interface ArtisanServices {
  identity: IdentityApi;
  catalog: CatalogApi;
  repo: ArtisanProfileRepository;
  profiles: ArtisanProfileService;
  verification: VerificationService;
  kyc: KycService;
}

export function createArtisanServices(deps: ArtisansDependencies): ArtisanServices {
  const { db, crypto, clock, events, logger, rateLimiter, uploads, kycProvider, identity, catalog } = deps;
  const repo = new PrismaArtisanProfileRepository(db);
  const verifications = new PrismaVerificationRepository(db, crypto.cipher);
  const kyc = new PrismaKycRepository(db, crypto.cipher);
  return {
    identity,
    catalog,
    repo,
    profiles: new ArtisanProfileService({ db, repo, identity, catalog, uploads, events }),
    verification: new VerificationService(repo, verifications, kyc, clock),
    kyc: new KycService({
      profiles: repo,
      verifications,
      kyc,
      provider: kycProvider,
      identity,
      rateLimiter,
      events,
      clock,
      logger,
    }),
  };
}
