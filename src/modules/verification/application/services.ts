import type { DecisionLog } from '../../../shared/audit/index.js';
import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Logger } from '../../../shared/http/logger.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { ArtisansApi } from '../../artisans/index.js';
import type { BusinessesApi } from '../../businesses/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { VendorsApi } from '../../vendors/index.js';
import type { CaseRepository } from '../domain/repositories.js';
import { PrismaCaseRepository } from '../infrastructure/prisma-case-repository.js';
import { PrismaOfficerRepository } from '../infrastructure/prisma-officer-repository.js';
import { ApplicantService } from './applicant-service.js';
import { DecisionService } from './decision-service.js';
import { OfficerAdminService } from './officer-admin-service.js';
import { OfficerService } from './officer-service.js';
import { Subjects } from './subjects.js';
import { TriageService } from './triage-service.js';

export interface VerificationDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  logger: Logger;
  uploads: Uploads;
  decisions: DecisionLog;
  identity: IdentityApi;
  catalog: CatalogApi;
  artisans: ArtisansApi;
  businesses: BusinessesApi;
  vendors: VendorsApi;
}

export interface VerificationServices {
  uploads: Uploads;
  identity: IdentityApi;
  cases: CaseRepository;
  subjects: Subjects;
  applicants: ApplicantService;
  triage: TriageService;
  decisions: DecisionService;
  officers: OfficerService;
  officerAdmin: OfficerAdminService;
}

export function createVerificationServices(deps: VerificationDependencies): VerificationServices {
  const { db, crypto, clock, events, logger, uploads, decisions, identity } = deps;
  const cases = new PrismaCaseRepository(db, crypto.cipher, crypto.blindIndex);
  const officers = new PrismaOfficerRepository(db);
  const subjects = new Subjects({
    artisans: deps.artisans,
    businesses: deps.businesses,
    catalog: deps.catalog,
    identity,
    vendors: deps.vendors,
  });
  return {
    uploads,
    identity,
    cases,
    subjects,
    applicants: new ApplicantService({ db, cases, subjects, uploads, events, clock }),
    triage: new TriageService({ db, cases, officers, subjects, events, clock }),
    decisions: new DecisionService({ db, cases, subjects, decisions, events, clock, logger }),
    officers: new OfficerService({ db, cases, uploads, events, clock }),
    officerAdmin: new OfficerAdminService({ db, officers, cases, identity, decisions }),
  };
}
