import type { CryptoServices } from '../../../shared/crypto/index.js';
import type { Database } from '../../../shared/database/index.js';
import type { EventBus } from '../../../shared/events/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { CustomersApi } from '../../customers/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import type { IdentityApi } from '../../identity/index.js';
import {
  PrismaProjectRepository,
  PrismaRequestRepository,
} from '../infrastructure/prisma-project-repositories.js';
import { ProjectService } from './project-service.js';
import { RequestService } from './request-service.js';
import type { ViewDeps } from './views.js';

export interface ProjectsDependencies {
  db: Database;
  crypto: CryptoServices;
  clock: Clock;
  events: EventBus;
  uploads: Uploads;
  identity: IdentityApi;
  catalog: CatalogApi;
  customers: CustomersApi;
  discovery: DiscoveryApi;
}

export interface ProjectsServices {
  projects: ProjectService;
  requests: RequestService;
  views: ViewDeps;
}

export function createProjectsServices(deps: ProjectsDependencies): ProjectsServices {
  const { db, crypto, clock, events, uploads, identity, catalog, customers, discovery } = deps;
  const projectRepo = new PrismaProjectRepository(db, crypto.cipher);
  const requestRepo = new PrismaRequestRepository(db);
  return {
    projects: new ProjectService({
      db,
      projects: projectRepo,
      requests: requestRepo,
      uploads,
      customers,
      catalog,
      discovery,
      events,
      clock,
    }),
    requests: new RequestService(db, projectRepo, requestRepo, events, clock),
    views: { projects: projectRepo, requests: requestRepo, uploads, catalog, discovery, identity, clock },
  };
}
