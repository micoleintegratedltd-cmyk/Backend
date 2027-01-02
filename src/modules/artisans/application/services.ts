import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { RateLimiter } from '../../../shared/http/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Mailer } from '../../../shared/mail/index.js';
import type { SmsSender } from '../../../shared/sms/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { ArtisanProfileRepository } from '../domain/repositories.js';
import {
  PrismaDocumentRepository,
  PrismaReviewRepository,
} from '../infrastructure/prisma-document-repositories.js';
import { PrismaArtisanProfileRepository } from '../infrastructure/prisma-profile-repository.js';
import {
  PrismaKycRepository,
  PrismaVerificationRepository,
} from '../infrastructure/prisma-verification-repository.js';
import { ApplicationService } from './application-service.js';
import { DocumentService } from './document-service.js';
import { KycService } from './kyc-service.js';
import type { KycProvider } from './ports.js';
import { ArtisanProfileService } from './profile-service.js';
import { ReviewService } from './review-service.js';
import { VerificationService } from './verification-service.js';

export interface ArtisansDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  rateLimiter: RateLimiter;
  uploads: Uploads;
  // Null when the identity check is switched off.
  kycProvider: KycProvider | null;
  mailer: Mailer;
  sms: SmsSender;
  appUrl: string;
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
  documents: DocumentService;
  applications: ApplicationService;
  reviews: ReviewService;
}

export function createArtisanServices(deps: ArtisansDependencies): ArtisanServices {
  const { db, crypto, clock, events, logger, rateLimiter, uploads, kycProvider, identity, catalog } = deps;
  const documents = new PrismaDocumentRepository(db);
  const repo = new PrismaArtisanProfileRepository(db);
  const verifications = new PrismaVerificationRepository(db, crypto.cipher);
  const kyc = new PrismaKycRepository(db, crypto.cipher, crypto.blindIndex);
  const kycRequired = kycProvider !== null;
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
    documents: new DocumentService(db, repo, documents, uploads),
    applications: new ApplicationService({
      db,
      profiles: repo,
      verifications,
      kyc,
      documents,
      identity,
      catalog,
      clock,
      events,
      kycRequired,
    }),
    reviews: new ReviewService({
      db,
      profiles: repo,
      kyc,
      kycRequired,
      documents,
      reviews: new PrismaReviewRepository(db),
      identity,
      signer: crypto.signer,
      events,
      mailer: deps.mailer,
      sms: deps.sms,
      clock,
      logger,
      appUrl: deps.appUrl,
    }),
  };
}
